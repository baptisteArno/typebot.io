import { mapRecordsToVariables } from "./mapRecordsToVariables";

type Mapping = { fieldName?: string; variableId?: string };

// The answer is JSON text. Top-level fields are available by name and the
// whole text is available as "result".
export const mapAnswerToVariables = ({
  answer,
  responseMapping,
}: {
  answer: { text: string; data: unknown };
  responseMapping: Mapping[] | undefined;
}) => {
  const fields =
    typeof answer.data === "object" &&
    answer.data !== null &&
    !Array.isArray(answer.data)
      ? answer.data
      : {};
  return mapRecordsToVariables({
    records: [{ ...fields, result: answer.text }],
    responseMapping,
  });
};
