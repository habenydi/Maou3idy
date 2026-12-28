import { Role } from "@prisma/client";
import { AuthSyncController } from "./auth-sync.controller";

// The auth admin service emits these with { id, email, name } only (no role):
// apps/auth/src/admin/admin.service.ts banUser / activateUser / disableUser.
const payload = { id: "u1", email: "u1@x.io", name: "U1" };

describe("AuthSyncController account status events", () => {
  let updateMany: jest.Mock;
  let controller: AuthSyncController;

  beforeEach(() => {
    updateMany = jest.fn().mockResolvedValue({ count: 1 });
    controller = new AuthSyncController({
      user: { updateMany },
    } as never);
  });

  it("user.banned sets the role to BANNED", async () => {
    await controller.handleUserBanned(payload);

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { role: Role.BANNED },
    });
  });

  it("user.activated applies what auth's activateUser sets: role USER, verified", async () => {
    await controller.handleUserActivated(payload);

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { role: Role.USER, verified: true },
    });
  });

  it("user.disabled applies what auth's disableUser sets: unverified, role unchanged", async () => {
    await controller.handleUserDisabled(payload);

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { verified: false },
    });
  });

  it("an event without an id changes nothing", async () => {
    await controller.handleUserBanned({} as never);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it("a database error is logged, not thrown (like the other handlers)", async () => {
    updateMany.mockRejectedValue(new Error("db down"));

    await expect(controller.handleUserBanned(payload)).resolves.toBeUndefined();
  });
});
