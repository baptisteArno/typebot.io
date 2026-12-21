import { BaseListPlugin } from "@platejs/list-classic";
import { createSlateEditor, type Descendant, type Element } from "./plate";
import { plateCorePlugins } from "./plateCorePlugins";

type Options = {
  flavour?: "commonmark" | "whatsapp";
};

const defaultOptions = {
  flavour: "commonmark",
} as const satisfies Options;

export const convertRichTextToMarkdown = (
  richText: Element[] | Descendant[],
  { flavour = defaultOptions.flavour }: Options = defaultOptions,
) => {
  const editor = createSlateEditor({
    plugins: [...plateCorePlugins, BaseListPlugin],
  });

  return editor.api.markdown
    .serialize({
      value: normalizeLegacyElements(richText),
      preserveEmptyParagraphs: false,
      remarkStringifyOptions: {
        join: [
          (left, right) => {
            // This is because currently every new line in a text bubble is represented by an empty paragraph node.
            if (
              (left.type as string) === "paragraph" ||
              (right.type as string) === "paragraph" ||
              (left.type as string) === "listItem" ||
              (right.type as string) === "listItem"
            )
              return 0;
            return 1;
          },
        ],
        ...(flavour === "whatsapp"
          ? {
              handlers: {
                text: textHandler,
                link: (node, _parent, state, info) => {
                  const text = state.containerPhrasing(node, info);
                  return text ? `${text} (${node.url})` : node.url;
                },
                delete: (node, _parent, state, info) => {
                  const value = state.containerPhrasing(node, info);
                  return `~${value}~`;
                },
                strong: (node, _parent, state, info) => {
                  const value = state.containerPhrasing(node, info);
                  return `*${value}*`;
                },
                mdxJsxTextElement: (node, _parent, state, info) => {
                  return state.containerPhrasing(node, info);
                },
              },
            }
          : {
              handlers: {
                text: textHandler,
                link: (node, _parent, state, info) => {
                  const text = state.containerPhrasing(node, info);
                  return text ? `[${text}](${node.url})` : node.url;
                },
              },
            }),
      },
    })
    .slice(0, -1);
};

// Avoid any sort of escaping or sanitization.
const textHandler = (node: any) => node.value;

// Legacy rich text can store paragraphs as "paragraph" elements or without a
// type at all. The preview renders them, but the markdown serializer silently
// drops unknown element types, which produced empty messages through the
// chat API. Normalize them to the current paragraph type before serializing.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isDescendant = (value: unknown): value is Descendant => {
  if (!isRecord(value)) return false;
  if (Array.isArray(value.children)) return value.children.every(isDescendant);
  return typeof value.text === "string";
};

const normalizeLegacyElements = (elements: Descendant[]): Descendant[] =>
  elements.map((element) => {
    if (!isRecord(element) || !Array.isArray(element.children)) return element;
    const children = element.children.filter(isDescendant);
    if (children.length !== element.children.length) return element;
    const type = element.type;
    return {
      ...element,
      type:
        typeof type === "string" && type && type !== "paragraph" ? type : "p",
      children: normalizeLegacyElements(children),
    };
  });
