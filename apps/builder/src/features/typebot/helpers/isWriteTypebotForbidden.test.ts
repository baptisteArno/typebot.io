import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import { expect, it } from "vitest";
import { isWriteTypebotForbidden } from "./isWriteTypebotForbidden";

const user = { id: "user-id" };

const isForbiddenTo = ({
  role,
  collaboration,
}: {
  role?: WorkspaceRole;
  collaboration?: CollaborationType;
}) =>
  isWriteTypebotForbidden(
    {
      collaborators: collaboration
        ? [{ userId: user.id, type: collaboration }]
        : [],
      workspace: {
        isSuspended: false,
        isPastDue: false,
        members: role ? [{ userId: user.id, role }] : [],
      },
    },
    user,
  );

const collaboration = CollaborationType.WRITE;

it(`allows a guest with ${collaboration} collaboration`, async () => {
  expect(
    await isForbiddenTo({ role: WorkspaceRole.GUEST, collaboration }),
  ).toBe(false);
});

it(`forbids someone with ${collaboration} collaboration removed from the workspace`, async () => {
  expect(await isForbiddenTo({ collaboration })).toBe(true);
});

it("forbids a guest with READ collaboration", async () => {
  expect(
    await isForbiddenTo({
      role: WorkspaceRole.GUEST,
      collaboration: CollaborationType.READ,
    }),
  ).toBe(true);
});

it("allows a member without collaboration", async () => {
  expect(await isForbiddenTo({ role: WorkspaceRole.MEMBER })).toBe(false);
});
