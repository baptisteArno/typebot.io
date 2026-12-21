import { PrismaClient } from "@prisma/client";
import type {} from "@typebot.io/config/tests/globalSetup";
import { createPrismaAdapter } from "@typebot.io/prisma/createPrismaAdapter";
import { afterAll, expect, inject, it } from "vitest";
import { convertInvitationsToCollaborations } from "./convertInvitationsToCollaborations";
import { getNewUserInvitations } from "./getNewUserInvitations";
import { joinWorkspaces } from "./joinWorkspaces";

const prisma = new PrismaClient({
  adapter: createPrismaAdapter(inject("pgContainerDatabaseUri")),
});

afterAll(() => prisma.$disconnect());

it("does not restore access revoked between sign-up and invitation acceptance", async () => {
  const email = "workspace-cleanup@example.invalid";
  const { id } = await prisma.user.create({
    data: { email, onboardingCategories: [] },
  });
  const createWorkspace = (name: string) =>
    prisma.workspace.create({
      data: {
        name,
        invitations: { create: { email, type: "ADMIN" } },
        typebots: {
          create: {
            name,
            groups: [],
            variables: [],
            edges: [],
            theme: {},
            settings: {},
            invitations: { create: { email, type: "WRITE" } },
          },
        },
      },
    });
  const target = await createWorkspace("Deleting");
  const other = await createWorkspace("Other");
  const { invitations, workspaceInvitations } = await getNewUserInvitations(
    prisma,
    email,
  );
  await prisma.$transaction([
    prisma.workspace.update({
      where: { id: target.id },
      data: { isSuspended: true, invitations: { deleteMany: {} } },
    }),
    prisma.invitation.deleteMany({
      where: { typebot: { workspaceId: target.id } },
    }),
  ]);

  await convertInvitationsToCollaborations(prisma, { id, email }, invitations);
  expect(
    await prisma.memberInWorkspace.findMany({
      where: { userId: id },
      select: { workspaceId: true, role: true },
    }),
  ).toEqual([{ workspaceId: other.id, role: "GUEST" }]);
  await joinWorkspaces(prisma, { id, email }, workspaceInvitations);
  expect(
    await prisma.memberInWorkspace.findMany({
      where: { userId: id },
      select: { workspaceId: true, role: true },
    }),
  ).toEqual([{ workspaceId: other.id, role: "ADMIN" }]);
  expect(
    await prisma.collaboratorsOnTypebots.findMany({
      where: { userId: id },
      select: { typebot: { select: { workspaceId: true } } },
    }),
  ).toEqual([{ typebot: { workspaceId: other.id } }]);
});
