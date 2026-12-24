import { expect, it, mock } from "bun:test";
import type { GetServerSidePropsContext } from "next";

let version: string | null;

mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async () => ({
        id: "public-bot-id",
        version,
        groups: [],
        settings: {},
        typebot: {
          name: "Bot",
          isClosed: false,
          isArchived: false,
          workspace: { isSuspended: false },
        },
      }),
    },
  },
}));
mock.module("@/components/TypebotPageV2", () => ({
  TypebotPageV2: () => null,
}));
mock.module("@/components/ErrorPage", () => ({ ErrorPage: () => null }));
mock.module("@/components/NotFoundPage", () => ({ NotFoundPage: () => null }));

const { getServerSideProps: getLegacyBotEngineProps } = await import(
  "@/pages/legacy-bot-engine/[publicId]"
);
const { getServerSideProps: getOldProps } = await import(
  "@/pages/old/[[...publicId]]"
);

const pages = [
  ["/legacy-bot-engine", getLegacyBotEngineProps],
  ["/old", getOldProps],
] as const;

const visit = (path: string) =>
  ({
    params: { publicId: "my-bot" },
    query: { publicId: "my-bot" },
    resolvedUrl: `${path}/my-bot?Name=Jane`,
    req: { headers: { host: "viewer.example.com" } },
  }) as unknown as GetServerSidePropsContext;

it.each(pages)(
  "%s sends a bot that has a version to its page, with the prefilled variables",
  async (path, getProps) => {
    version = "6.1";
    expect(await getProps(visit(path))).toEqual({
      redirect: { destination: "/my-bot?Name=Jane", permanent: false },
    });
  },
);

it.each(pages)(
  "%s still runs a bot without a version",
  async (path, getProps) => {
    version = null;
    expect(await getProps(visit(path))).toMatchObject({
      props: { publishedTypebot: { id: "public-bot-id" } },
    });
  },
);
