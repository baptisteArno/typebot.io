import { expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@tolgee/react", () => ({
  useTranslate: () => ({ t: (key: string) => key }),
}));
mock.module("@/components/inputs/BasicNumberInput", () => ({
  BasicNumberInput: () => null,
}));

const { TypingEmulationForm } = await import("./TypingEmulationForm");

const speedLabel = "settings.sideMenu.typing.emulation.speed.label";

const renderForm = (enabled: boolean | undefined) =>
  renderToStaticMarkup(
    <TypingEmulationForm typingEmulation={{ enabled }} onUpdate={() => {}} />,
  );

it("shows the typing settings unless the typing animation is disabled", () => {
  expect(renderForm(undefined)).toContain(speedLabel);
  expect(renderForm(true)).toContain(speedLabel);
  expect(renderForm(false)).not.toContain(speedLabel);
});
