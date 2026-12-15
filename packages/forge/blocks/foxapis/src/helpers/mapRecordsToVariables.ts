import { getFieldValue } from "./getFieldValue";

type Mapping = { fieldName?: string; variableId?: string };

export const mapRecordsToVariables = ({
  records,
  responseMapping,
}: {
  records: Record<string, unknown>[];
  responseMapping: Mapping[] | undefined;
}) => {
  const variables: { id: string; value: unknown }[] = [];
  const missingFields: string[] = [];
  for (const { fieldName, variableId } of responseMapping ?? []) {
    if (!fieldName || !variableId) continue;
    const values = records
      .map((record) => getFieldValue(record, fieldName))
      .filter((value) => value !== undefined && value !== null);
    if (values.length === 0) {
      missingFields.push(fieldName);
      continue;
    }
    variables.push({
      id: variableId,
      value: records.length === 1 ? values[0] : values,
    });
  }
  return { variables, missingFields };
};
