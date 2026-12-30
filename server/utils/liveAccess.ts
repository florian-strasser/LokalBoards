import { authorizeBoard, resolveSessionToken } from "./auth";

// Whether a live connection may stay where it is.
//
// A page joins its board, its card and the dashboard when it opens, and from
// then on hears whatever is said there. Joining is checked, but what is
// allowed can change while the page stays open: somebody is taken off the
// board, the board is made private, an account is deleted, a session ends.
// server/plugins/socket.io.ts asks this about every connection each half
// minute, whenever one of those things happens (`recheckLiveAccess`), and
// before a connection that dropped is given back what it had.
//
// One of these is made for each round. It asks the database about each session
// and each board once, however many tabs have them open.

export function createLiveAccess(db: any) {
  const asked = new Map<string, Promise<any>>();
  const once = <T>(key: string, ask: () => Promise<T>): Promise<T> => {
    if (!asked.has(key)) asked.set(key, ask());
    return asked.get(key)!;
  };

  const userOf = (token: string | null | undefined): Promise<any> =>
    once(`session:${token ?? ""}`, async () => {
      const result = await resolveSessionToken(token);
      return result.status === "ok" ? result.user : null;
    });

  const mayRead = (userId: string, boardId: number): Promise<boolean> =>
    once(`board:${boardId}:${userId}`, async () => {
      const [[board]]: any = await db.execute(
        "SELECT `id`, `user`, `status` FROM `boards` WHERE `id` = ?",
        [boardId],
      );
      return !!board && (await authorizeBoard(db, board, userId, "read")).ok;
    });

  // Asked of the card, not remembered from when it was opened: a card can be
  // moved to another board.
  const boardOf = (cardId: number): Promise<number | null> =>
    once(`card:${cardId}`, async () => {
      const [[row]]: any = await db.execute(
        "SELECT a.board AS board FROM cards c JOIN areas a ON a.id = c.area WHERE c.id = ?",
        [cardId],
      );
      return row?.board ?? null;
    });

  /** Whether this person may still hear everything these rooms are told. */
  const mayStay = async (user: any, rooms: Iterable<string>): Promise<boolean> => {
    for (const room of rooms) {
      const [, kind, id] = /^(board|card|dashboard)-(.+)$/.exec(room) ?? [];
      // A connection's own rooms, which nobody else is told about.
      if (!kind) continue;
      if (!user) return false;
      if (kind === "dashboard") {
        if (id !== user.id) return false;
        continue;
      }
      const boardId = kind === "card" ? await boardOf(Number(id)) : Number(id);
      if (!boardId || !(await mayRead(user.id, boardId))) return false;
    }
    return true;
  };

  return { userOf, mayStay };
}
