import {
  instanceRequiresTwoFactor,
  twoFactorAvailable,
} from "../../../utils/twoFactor";

export default authHandler("GET", "admin", async ({ db }) => {
  const [users] = await db.execute(
    "SELECT id, name, email, image, role, type, emailNotifications, twoFactor, twoFactorRequired, createdAt, updatedAt FROM `user` ORDER BY createdAt DESC",
  );

  return {
    success: true,
    // What the user forms need to say about two-factor sign-in: whether the
    // instance requires it of everybody anyway, and whether it can send a code.
    twoFactor: {
      instance: instanceRequiresTwoFactor(),
      available: twoFactorAvailable(),
    },
    users: users.map((user: any) => ({
      id: user.id,
      username: user.name,
      email: user.email,
      image: user.image,
      role: user.role,
      type: user.type || "human",
      emailNotifications: !!user.emailNotifications,
      // Switched on by the account itself, and required by an administrator.
      twoFactor: !!user.twoFactor,
      twoFactorRequired: !!user.twoFactorRequired,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })),
  };
});
