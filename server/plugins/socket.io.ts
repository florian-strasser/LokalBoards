import type { NitroApp } from "nitropack";
import { Server as Engine } from "engine.io";
import { Server } from "socket.io";
import { defineEventHandler } from "h3";
import { WebSocketServer } from "ws";
import { onRecheckLiveAccess, setServerSocket } from "../utils/socket";
import { createLiveAccess } from "../utils/liveAccess";
import { setupDatabase } from "../../app/lib/databaseSetup";
import { authorizeBoard, resolveSessionToken } from "../utils/auth";

export default defineNitroPlugin((nitroApp: NitroApp) => {
  const engine = new Engine();
  const io = new Server({
    // Recover the session after a brief disconnection (background-tab timer
    // throttling, a network blip, or a proxy idle timeout) instead of doing a
    // cold reconnect: the socket keeps its id and rooms, and any board events
    // missed during the gap are replayed. Reduces the "connection was lost"
    // churn seen after sitting on a board for a while.
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
  });

  // Set the server socket for API access
  setServerSocket(io);

  io.bind(engine);

  // Nitro hands WebSocket connections over through crossws, which carries a
  // copy of `ws` compiled into its own files. No update and no audit reaches
  // that copy, and in it anybody could fill the server's memory until it
  // stopped, without signing in: send pings and never read the answers. The
  // package itself, kept current in package.json, takes the connections
  // instead. This has to be set before the server starts listening, as it is
  // here: the options are read once, then.
  //
  // It takes messages of 100 MB unless told otherwise, from anybody, signed in
  // or not. Engine.IO's own limit, 1 MB, covers the connections it opens itself
  // and its polling, so it is passed on. A message is one card, one comment or
  // one board's settings, with its files as links.
  const { options } = nitroApp.h3App;
  options.websocket = {
    ...options.websocket,
    wss: new WebSocketServer({ noServer: true, maxPayload: engine.opts.maxHttpBufferSize }),
  } as typeof options.websocket;

  const db = setupDatabase();

  // Sockets carry the same session cookie as the rest of the app, so the
  // connection can be tied to a real account instead of trusting whatever the
  // client claims to be. Anonymous connections are still allowed (the handshake
  // is shared with clients that only listen), but they are given no identity and
  // pass no access check, so they can neither read nor inject anything.
  //
  // The lookup itself is remembered, not a flag saying it has started: a client
  // that joins its board and its card in the same tick calls this twice at once,
  // and a flag set before the `await` made the second call read the session as
  // "resolved, nobody". Its access check then failed and the card was never
  // joined — so a card opened straight after the page loaded received no live
  // comments or presence until it was closed and opened again.
  //
  // It is remembered until the connection is looked at again (`checkConnections`),
  // not for good: a session can end while its page is open.
  const sessionUser = (socket: any): Promise<any> => {
    socket.data.userPromise ??= (async () => {
      try {
        if (!socket.data.token) return null;
        const result = await resolveSessionToken(socket.data.token);
        return result.status === "ok" ? result.user : null;
      } catch (err) {
        logger.error("Socket session resolution failed:", err);
        return null;
      }
    })();
    return socket.data.userPromise;
  };

  // The session token a connection was opened with.
  const tokenOf = (socket: any): string | null => {
    const token = (socket.handshake.headers?.cookie || "")
      .split(";")
      .map((c: string) => c.trim())
      .find((c: string) => c.startsWith("session_token="))
      ?.slice("session_token=".length);
    try {
      return token ? decodeURIComponent(token) : null;
    } catch {
      return null;
    }
  };

  // Board access for a socket, memoised briefly: these checks sit in front of
  // every realtime event, and a board's membership does not change per keystroke.
  //
  // What a socket may do is what the same person may do through the API.
  // Joining a board or a card to watch it takes `read`. Telling the others
  // that something changed takes `edit` — the change itself went through the
  // API, which wanted edit access for it — and a board's own settings and
  // its deletion take its owner. Anything less, and somebody who may only
  // look, or any signed-in person on a public board, could show everyone
  // else cards and comments that were never written.
  const ACCESS_TTL_MS = 30_000;
  type Need = "read" | "edit" | "owner";
  const canAccessBoard = async (socket: any, boardId: any, need: Need = "read") => {
    const id = Number(boardId);
    if (!Number.isInteger(id) || id <= 0) return false;
    const user = await sessionUser(socket);
    if (!user) return false;

    socket.data.access ??= new Map<string, { ok: boolean; at: number }>();
    const key = `${id}:${need}`;
    const cached = socket.data.access.get(key);
    if (cached && Date.now() - cached.at < ACCESS_TTL_MS) return cached.ok;

    let ok = false;
    try {
      const [[board]]: any = await db.query(
        "SELECT * FROM `boards` WHERE id = ?",
        [id],
      );
      if (board && need === "owner") {
        ok = board.user === user.id;
      } else if (board) {
        const decision = await authorizeBoard(db, board, user.id, need);
        ok = !!decision.ok;
      }
    } catch (err) {
      logger.error("Socket board access check failed:", err);
    }
    socket.data.access.set(key, { ok, at: Date.now() });
    return ok;
  };

  // Which board a card belongs to. Cached because comment events are per card.
  const boardOfCard = async (cardID: any) => {
    const id = Number(cardID);
    if (!Number.isInteger(id) || id <= 0) return null;
    try {
      const [[row]]: any = await db.query(
        "SELECT a.board AS board FROM cards c JOIN areas a ON a.id = c.area WHERE c.id = ?",
        [id],
      );
      return row?.board ?? null;
    } catch (err) {
      logger.error("Socket card lookup failed:", err);
      return null;
    }
  };

  const canAccessCard = async (socket: any, cardID: any, need: Need = "read") => {
    const boardId = await boardOfCard(cardID);
    return boardId ? canAccessBoard(socket, boardId, need) : false;
  };

  // Live presence: who currently has a card open, keyed by card id then socket
  // id. Purely in-memory — it describes "right now", so losing it on restart is
  // correct. Multiple tabs of the same person collapse to one entry.
  const cardPresence = new Map<string, Map<string, any>>();

  // Which board a card belongs to, learned from joinCard. Needed so presence can
  // also be broadcast to everyone looking at the board (the faces on the tiles),
  // not just to those inside the card.
  const cardBoard = new Map<string, string>();

  const presenceUsers = (cardID: string | number) => {
    const sockets = cardPresence.get(String(cardID));
    if (!sockets) return [];
    const byUser = new Map<string, any>();
    for (const user of sockets.values()) {
      if (user?.id) byUser.set(user.id, user);
    }
    return Array.from(byUser.values());
  };

  const broadcastPresence = (cardID: string | number) => {
    const payload = {
      cardID: Number(cardID),
      users: presenceUsers(cardID),
    };
    io.to(`card-${cardID}`).emit("cardPresence", payload);
    const boardId = cardBoard.get(String(cardID));
    if (boardId) io.to(`board-${boardId}`).emit("cardPresence", payload);
  };

  const dropPresence = (socketId: string, cardID?: string) => {
    const keys = cardID ? [String(cardID)] : Array.from(cardPresence.keys());
    for (const key of keys) {
      const sockets = cardPresence.get(key);
      if (sockets?.delete(socketId)) {
        if (sockets.size === 0) cardPresence.delete(key);
        broadcastPresence(key);
        // Forget the board mapping only once nobody is left on the card, so the
        // broadcast above can still reach the board room.
        if (!cardPresence.has(key)) cardBoard.delete(key);
      }
    }
  };

  // Everything currently open on a board — sent to a client as it joins, since
  // it would otherwise only learn about presence from the next change.
  const boardPresence = (boardId: string | number) => {
    const entries = [];
    for (const [cardID, board] of cardBoard) {
      if (String(board) !== String(boardId)) continue;
      const users = presenceUsers(cardID);
      if (users.length) entries.push({ cardID: Number(cardID), users });
    }
    return entries;
  };

  // Joining is checked, and what is allowed can change afterwards. So every
  // connection is looked at again each half minute, and at once when access was
  // taken away here (`recheckLiveAccess`).
  //
  // One that hears something it may not any more is hung up, not just taken
  // out of the room. The page then does what it does after any lost
  // connection: it connects again, asks to join, is refused, and reads what it
  // shows from the API, which is how it finds out that the board is gone or
  // that nobody is signed in. Nothing sent after the hanging up reaches it.
  const CHECK_EVERY_MS = 30_000;
  const checkConnections = async () => {
    const access = createLiveAccess(db);
    for (const socket of io.sockets.sockets.values()) {
      const user = await access.userOf(socket.data.token);
      if (await access.mayStay(user, socket.rooms)) {
        socket.data.userPromise = Promise.resolve(user);
        socket.data.access?.clear();
      } else {
        logger.debug(`Socket ${socket.id} lost access and is disconnected`);
        socket.conn.close();
      }
    }
  };

  // One round at a time. Something that changes during one may concern a
  // connection it has already passed, so another follows.
  let checking = false;
  let checkAgain = false;
  const recheck = async () => {
    checkAgain = true;
    if (checking) return;
    checking = true;
    try {
      while (checkAgain) {
        checkAgain = false;
        await checkConnections();
      }
    } catch (err) {
      // The database not answering says nothing about anybody's access. The
      // next round asks again.
      logger.error("Could not check the live connections:", err);
    } finally {
      checking = false;
    }
  };
  onRecheckLiveAccess(recheck);
  const timer = setInterval(recheck, CHECK_EVERY_MS);
  timer.unref();
  nitroApp.hooks.hook("close", () => clearInterval(timer));

  // A connection that dropped comes back to its rooms with everything said in
  // them meanwhile, without joining again. Not when it has lost one of them
  // since: then it starts afresh, like any new connection.
  const Recovering: any = io.adapter();
  io.adapter(
    class extends Recovering {
      async restoreSession(pid: string, offset: string) {
        const session = await super.restoreSession(pid, offset);
        if (!session) return null;
        const access = createLiveAccess(db);
        const user = await access.userOf(session.data.token);
        if (session.data.token && !user) return null;
        return (await access.mayStay(user, session.rooms)) ? session : null;
      }
    } as any,
  );

  io.on("connection", (socket) => {
    logger.debug("A user connected:", socket.id);
    // A connection that was given back keeps the one it had.
    socket.data.token ??= tokenOf(socket);

    // The caller's own dashboard room. Unlike a board room this is not gated on
    // a board — it is the user's own — so the session decides the name and a
    // client cannot ask to listen to somebody else's.
    socket.on("joinDashboard", async () => {
      const user = await sessionUser(socket);
      if (!user) return;
      socket.join(`dashboard-${user.id}`);
      socket.join(`user-${socket.id}`);
      logger.debug(`User ${socket.id} joined dashboard ${user.id}`);
    });

    // Handle joining a board
    socket.on("joinBoard", async ({ boardId }) => {
      // Room membership is what decides who receives a board's realtime events
      // and its presence, so it has to be gated on real access — not on the
      // client asking nicely.
      if (!(await canAccessBoard(socket, boardId))) return;
      socket.join(`board-${boardId}`);
      socket.join(`user-${socket.id}`);
      // Catch the joiner up on who is currently in which card.
      socket.emit("boardPresence", {
        boardId: Number(boardId),
        cards: boardPresence(boardId),
      });
      logger.debug(`User ${socket.id} joined board ${boardId}`);
    });

    // Handle joining a card. When the client sends its `user`, the socket also
    // counts towards the card's live presence (the faces shown in the modal).
    socket.on("joinCard", async ({ cardID, boardID, user: _ignored }) => {
      // The identity shown to everyone else comes from the session, never from
      // the client: otherwise anyone could put someone else's face on a card.
      const me = await sessionUser(socket);
      const boardId = await boardOfCard(cardID);
      if (!boardId || !(await canAccessBoard(socket, boardId))) return;

      socket.join(`card-${cardID}`);
      socket.join(`user-${socket.id}`);
      if (me?.id) {
        const key = String(cardID);
        cardBoard.set(key, String(boardId));
        if (!cardPresence.has(key)) cardPresence.set(key, new Map());
        cardPresence.get(key)!.set(socket.id, {
          id: me.id,
          name: me.name,
          image: me.image,
          type: me.type || "human",
        });
        broadcastPresence(cardID);
      } else {
        // No identity to add (e.g. an API/read-only client), but the joiner
        // still needs to know who is already on the card — otherwise it sees
        // nobody until the next person comes or goes.
        socket.emit("cardPresence", {
          cardID: Number(cardID),
          users: presenceUsers(cardID),
        });
      }
      logger.debug(`User ${socket.id} joined card ${cardID}`);
    });

    // Leaving a card (modal closed) — drop presence and stop receiving its events.
    socket.on("leaveCard", ({ cardID }) => {
      socket.leave(`card-${cardID}`);
      dropPresence(socket.id, String(cardID));
    });

    // A closed tab / lost connection leaves every card it was present on.
    socket.on("disconnect", () => {
      dropPresence(socket.id);
    });

    // CommentCreated
    socket.on("commentCreated", async ({ cardID, comment }) => {
      if (!(await canAccessCard(socket, cardID, "edit"))) return;
      logger.debug(
        `Kommentar ${comment.id} wurde auf Card ${cardID} erstellt (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`card-${cardID}`).emit("addComment", {
        comment,
        cardID,
      });
    });

    // CommentDeleted
    socket.on("commentDeleted", async ({ cardID, commentId }) => {
      if (!(await canAccessCard(socket, cardID, "edit"))) return;
      logger.debug(
        `Kommentar ${commentId} wurde auf Card ${cardID} gelöscht (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`)
        .to(`card-${cardID}`)
        .emit("deleteComment", {
          commentId,
          cardID,
        });
    });

    // CommentUpdated
    socket.on("commentUpdated", async ({ cardID, comment }) => {
      if (!(await canAccessCard(socket, cardID, "edit"))) return;
      logger.debug(
        `Kommentar ${comment.id} wurde auf Card ${cardID} aktualisiert (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`)
        .to(`card-${cardID}`)
        .emit("updateComment", {
          comment,
          cardID,
        });
    });

    // BoardUpdated
    socket.on(
      "boardUpdated",
      async ({
        boardID,
        boardName,
        boardStatus,
        boardStyle,
        boardImage,
        boardColor,
      }) => {
        if (!(await canAccessBoard(socket, boardID, "owner"))) return;
        logger.debug(`Board ${boardID} wurde aktualisiert (user-${socket.id})`);
        io.except(`user-${socket.id}`)
          .to(`board-${boardID}`)
          .emit("updateBoard", {
            boardID,
            boardName,
            boardStatus,
            boardStyle,
            boardImage,
            boardColor,
          });
      },
    );

    // BoardDeleted
    socket.on("boardDeleted", async ({ boardID }) => {
      if (!(await canAccessBoard(socket, boardID, "owner"))) return;
      logger.debug(`Board ${boardID} wurde gelöscht (user-${socket.id})`);
      io.except(`user-${socket.id}`)
        .to(`board-${boardID}`)
        .emit("deletedBoard", {
          boardID,
        });
    });

    // AreasUpdated
    socket.on("areasUpdated", async ({ boardId, areas }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Area-Sortierung wurde auf Board ${boardId} angepasst (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`)
        .to(`board-${boardId}`)
        .emit("updateAreas", {
          areas,
          boardId,
        });
    });

    // AreaCreated
    socket.on("areaCreated", async ({ boardId, area }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Area ${area.id} wurde auf Board ${boardId} erstellt (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("addArea", {
        area,
        boardId,
      });
    });

    // AreaUpdated
    socket.on("areaUpdated", async ({ boardId, area }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Area ${area.id} wurde auf Board ${boardId} aktualisiert (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("updateArea", {
        area,
        boardId,
      });
    });

    // AreaDeleted
    socket.on("areaDeleted", async ({ boardId, area }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Area ${area} wurde auf Board ${boardId} gelöscht (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("deleteArea", {
        area,
        boardId,
      });
    });

    // CardCreated
    // `after` is set for a copy: the card it goes directly under. A new card
    // has none and goes to the bottom.
    socket.on("cardCreated", async ({ boardId, card, after }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Karte ${card.id} wurde auf Board ${boardId} erstellt (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("addCard", {
        card,
        boardId,
        after: Number(after) > 0 ? Number(after) : undefined,
      });
    });

    // CardUpdated
    socket.on("cardUpdated", async ({ boardId, attachments, card }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Karte ${card.id} wurde auf Board ${boardId} aktualisiert (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("updateCard", {
        card,
        attachments,
        boardId,
      });
    });

    // CardMoved
    socket.on(
      "cardMoved",
      async ({ boardId, cardId, fromAreaId, toAreaId, newIndex }) => {
        if (!(await canAccessBoard(socket, boardId, "edit"))) return;
        logger.debug(
          `Karte ${cardId} wurde von Area #${fromAreaId} zu #${toAreaId} auf Board ${boardId} geschoben (user-${socket.id})`,
        );
        io.except(`user-${socket.id}`)
          .to(`board-${boardId}`)
          .emit("movedCard", {
            cardId,
            fromAreaId,
            toAreaId,
            newIndex,
            boardId,
          });
      },
    );

    // CardOrderd
    socket.on("cardOrderd", async ({ boardId, cardId, areaId, newIndex }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Karte ${cardId} wurde innerhalb von Area #${areaId} auf Board ${boardId} sortiert (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`).to(`board-${boardId}`).emit("orderdCard", {
        cardId,
        areaId,
        newIndex,
        boardId,
      });
    });

    // A branch of the mind map was dragged somewhere else. The mover has
    // already saved it; this is only so the other boards move it too.
    socket.on("mapMoved", async ({ boardId, nodes }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      if (!Array.isArray(nodes) || !nodes.length) return;
      logger.debug(
        `${nodes.length} Knoten wurden auf der Mindmap von Board ${boardId} verschoben (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`)
        .to(`board-${boardId}`)
        .emit("movedMap", { boardId, nodes });
    });

    // CardDeleted
    socket.on("cardDeleted", async ({ boardId, card }) => {
      if (!(await canAccessBoard(socket, boardId, "edit"))) return;
      logger.debug(
        `Card ${card.id} wurde auf Board ${boardId} gelöscht (user-${socket.id})`,
      );
      io.except(`user-${socket.id}`)
        .to(`board-${boardId}`)
        .emit("deletedCard", {
          boardId,
          card,
        });
    });

    // CommentCountUpdated
    socket.on(
      "commentCountUpdated",
      async ({ boardId, cardId, commentCount }) => {
        if (!(await canAccessBoard(socket, boardId, "edit"))) return;
        logger.debug(
          `Comment count updated for card ${cardId} on board ${boardId} (user-${socket.id})`,
        );
        io.except(`user-${socket.id}`)
          .to(`board-${boardId}`)
          .emit("commentCountUpdated", {
            cardId,
            commentCount,
            boardId,
          });
      },
    );
  });

  nitroApp.router.use(
    "/socket.io/",
    defineEventHandler({
      handler(event) {
        engine.handleRequest(event.node.req, event.node.res);
        event._handled = true;
      },
      websocket: {
        open(peer) {
          // @ts-expect-error private method and property
          engine.prepare(peer._internal.nodeReq);
          // @ts-expect-error private method and property
          engine.onWebSocket(
            peer._internal.nodeReq,
            peer._internal.nodeReq.socket,
            peer.websocket,
          );
        },
      },
    }),
  );
});
