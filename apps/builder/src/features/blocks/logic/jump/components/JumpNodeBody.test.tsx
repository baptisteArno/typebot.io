import { expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/features/editor/providers/TypebotProvider", () => ({
  useTypebot: () => ({
    typebot: {
      groups: [{ id: "group1", title: "Menu", blocks: [{ id: "block1" }] }],
    },
  }),
}));

const { JumpNodeBody } = await import("./JumpNodeBody");

const renderText = (blockId: string | undefined) =>
  renderToStaticMarkup(
    <JumpNodeBody options={{ groupId: "group1", blockId }} />,
  ).replace(/<[^>]+>/g, "");

it("shows the position of the target block", () => {
  expect(renderText("block1").trim()).toBe("Jump to Menu at block 1");
});

it("warns when the target block was deleted", () => {
  expect(renderText("deleted")).toContain("Target block not found");
  expect(renderText(undefined)).not.toContain("Target block not found");
});
