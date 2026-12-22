import { createId } from "@paralleldrive/cuid2";
import test, { type APIRequestContext, expect } from "@playwright/test";
import { env } from "@typebot.io/env";
import { EventType } from "@typebot.io/events/constants";
import { importTypebotInDatabase } from "@typebot.io/playwright/databaseActions";
import { apiToken } from "@typebot.io/playwright/databaseSetup";
import prisma from "@typebot.io/prisma";
import { getTestAsset } from "./utils/playwright";

const code = "123456";
const pin = "1234";
const retries = [
  [code, pin],
  ["abc", code, pin],
  [code, "xyz", pin],
  ["abc", code, "xyz", pin],
  ["a", "b", code, pin],
  [code, "a", "b", pin],
];
const limits = [
  ["a", "b", "c"],
  [code, "a", "b", "c"],
];
const exits = [
  ["exit"],
  [code, "exit"],
  ["abc", "exit"],
  [code, "xyz", "exit"],
  ["abc", code, "xyz", "exit"],
];

for (const withReply of [true, false]) {
  const cases = [
    ...retries.map((replies) => ({ replies, end: "Success" })),
    ...limits.map((replies) => ({ replies, end: "Attempt limit" })),
    ...(withReply
      ? exits.map((replies) => ({ replies, end: "Goodbye" }))
      : [{ replies: ["exit", code, pin], end: "Success" }]),
  ];
  for (const { replies, end } of cases) {
    test(`transcript ${withReply ? "with" : "without"} On Reply for ${replies.join(", ")}`, async ({
      request,
    }) => {
      const id = createId();
      const publicId = `${id}-public`;
      await importTypebotInDatabase(
        getTestAsset("typebots/reply-transcript.json"),
        {
          id,
          publicId,
          ...(!withReply && {
            events: [
              {
                id: "start",
                type: EventType.START,
                graphCoordinates: { x: 0, y: 0 },
                outgoingEdgeId: "to-code-0",
              },
            ],
          }),
        },
      );
      const { chat, resultId } = await compareTranscript(request, id, replies);
      const answers = withReply
        ? replies.filter((reply) => reply !== "exit")
        : replies;
      expect(chat.at(-1)?.text).toBe(end);
      const result = await prisma.result.findUniqueOrThrow({
        where: { id: resultId },
        select: {
          answersV2: { orderBy: { createdAt: "asc" } },
          variables: true,
          hasStarted: true,
          isCompleted: true,
          setVariableHistory: {
            where: { variableId: "reply" },
            orderBy: { index: "asc" },
            select: { value: true },
          },
        },
      });
      expect(result.answersV2.map((answer) => answer.content)).toEqual(answers);
      expect(result.hasStarted).toBe(answers.length > 0);
      expect(result.isCompleted).toBe(answers.length > 0);
      expect(result.setVariableHistory.map((item) => item.value)).toEqual(
        withReply ? replies : [],
      );
      if (withReply)
        expect(result.variables).not.toContainEqual(
          expect.objectContaining({ value: "exit" }),
        );
    });
  }
}

test("Return records each Cards mapping once", async ({ request }) => {
  const id = createId();
  await importTypebotInDatabase(getTestAsset("typebots/reply-cards.json"), {
    id,
    publicId: `${id}-public`,
  });
  const { chat, resultId } = await compareTranscript(request, id, [
    "Paris",
    "London",
  ]);
  expect(chat.at(-1)?.text).toBe("Paris to London");
  const history = await prisma.setVariableHistoryItem.findMany({
    where: { resultId },
    orderBy: { index: "asc" },
    select: { value: true },
  });
  expect(history.map((item) => item.value)).toEqual(["Paris", "London"]);
});

const compareTranscript = async (
  request: APIRequestContext,
  id: string,
  replies: string[],
) => {
  const publicId = `${id}-public`;
  const format = { textBubbleContentFormat: "markdown" };
  const start = await request.post(`/api/v1/typebots/${publicId}/startChat`, {
    data: format,
    failOnStatusCode: true,
  });
  const { sessionId, resultId, messages } = await start.json();
  const chat = botMessages(messages);
  for (const message of replies) {
    const response = await request.post(
      `/api/v1/sessions/${sessionId}/continueChat`,
      { data: { ...format, message }, failOnStatusCode: true },
    );
    const turn = await response.json();
    chat.push({ role: "user", text: message }, ...botMessages(turn.messages));
  }
  const response = await request.get(
    `${env.NEXTAUTH_URL}/api/v1/typebots/${id}/results/${resultId}/transcript`,
    {
      headers: { Authorization: `Bearer ${apiToken}` },
      failOnStatusCode: true,
    },
  );
  const { transcript } = await response.json();
  expect(transcript).toEqual(
    chat.map((message) => expect.objectContaining(message)),
  );
  return { chat, resultId };
};

const botMessages = (messages: { content: { markdown: string } }[]) =>
  messages.map(({ content }) => ({ role: "bot", text: content.markdown }));
