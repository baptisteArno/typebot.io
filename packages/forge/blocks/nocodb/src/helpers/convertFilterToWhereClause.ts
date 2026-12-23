// See `where`: https://docs.nocodb.com/0.109.7/developer-resources/rest-apis/#query-params
// Example: (colName,eq,colValue)~or(colName2,gt,colValue2)

type Comparison = {
  input?: string;
  operator?: string;
  value?: string;
};

type Filter = {
  comparisons: Comparison[];
  joiner?: "AND" | "OR";
};

type WhereClauseConversion =
  | { status: "converted"; where: string | undefined }
  | { status: "refused"; reason: string };

// NocoDB has no way to escape a value that works on every version, so a filter
// holding a value it would not read back as is gets refused as a whole.
export const convertFilterToWhereClause = (
  filter: Filter | undefined,
): WhereClauseConversion => {
  if (!filter || !filter.comparisons || filter.comparisons.length === 0)
    return { status: "converted", where: undefined };

  for (const comparison of filter.comparisons) {
    const reason = findRefusalReason(comparison);
    if (reason) return { status: "refused", reason };
  }

  return {
    status: "converted",
    where: filter.comparisons
      .map(convertComparison)
      .join(`~${filter.joiner === "OR" ? "or" : "and"}`),
  };
};

const convertComparison = ({ input, operator, value }: Comparison) => {
  switch (operator) {
    case "Not equal":
      return `(${input},neq,${value})`;
    case "Contains":
      return `(${input},like,%${value}%)`;
    case "Greater than":
      return `(${input},gt,${value})`;
    case "Less than":
      return `(${input},lt,${value})`;
    case "Is set":
      return `(${input},isnot,null)`;
    case "Is empty":
      return `(${input},is,null)`;
    case "Starts with":
      return `(${input},like,${value}%)`;
    case "Ends with":
      return `(${input},like,%${value})`;
    default:
      return `(${input},eq,${value})`;
  }
};

const findRefusalReason = (comparison: Comparison): string | undefined => {
  const { input, operator, value } = comparison;
  if (!input) return "Select a field in every comparison of the NocoDB filter.";
  if (hasOperatorInFieldName(input))
    return `The NocoDB filter was not sent. Rename the field "${input}" without commas.`;
  if (hasFilterSyntax(convertComparison(comparison)))
    return `The NocoDB filter on "${input}" was not sent. Remove line breaks, "((", "(~" and joiners such as "~and(" from its field and value.`;
  if (operator === "Is set" || operator === "Is empty") return;
  if (!value)
    return operator === "Not equal"
      ? `The NocoDB filter on "${input}" was not sent. Give "Not equal" a value: without one, it would match every record.`
      : undefined;
  if (isDroppedOnDateColumns(value))
    return `The NocoDB filter on "${input}" was not sent. Replace its value: "null", or a date operator that misses its date or number, can make NocoDB ignore the comparison.`;
  if (hasWildcardInPlaceOfText(value, operator))
    return `The NocoDB filter on "${input}" was not sent. Replace the "%" or "_" that stands where "${operator}" expects text.`;
  if (escapesAppendedWildcard(value, operator))
    return `The NocoDB filter on "${input}" was not sent. Remove the "\\" at the end of its value.`;
};

const hasFilterSyntax = (convertedComparison: string) =>
  /\(\(|\(~|~(?:or|ornot|and|andnot|not)\(|[\n\r\u2028\u2029]/.test(
    convertedComparison,
  );

// NocoDB takes the first word between two commas as the operator
const hasOperatorInFieldName = (input: string) => /,\w+,/.test(`${input},`);

const dateOperatorsWithOperand = [
  "exactDate",
  "daysAgo",
  "daysFromNow",
  "hoursAgo",
  "hoursFromNow",
  "minutesAgo",
  "minutesFromNow",
];

// On a date column, NocoDB reads `dateOperator,operand` and drops the comparison when either is blank
const isDroppedOnDateColumns = (value: string) => {
  const [dateOperator = "", operand = ""] = value.split(",");
  if (dateOperator === "null") return true;
  return (
    ["", ...dateOperatorsWithOperand].includes(dateOperator) &&
    /^[%_]*$/.test(operand)
  );
};

// Depending on its version, NocoDB runs "%" and "_" from the value as wildcards
const hasWildcardInPlaceOfText = (
  value: string,
  operator: string | undefined,
) => {
  switch (operator) {
    case "Contains":
      return /^[%_]+$/.test(value);
    case "Starts with":
      return /^[%_]/.test(value);
    case "Ends with":
      return /[%_]$/.test(value);
    default:
      return false;
  }
};

// PostgreSQL and MySQL read "\%" as a literal "%"
const escapesAppendedWildcard = (value: string, operator: string | undefined) =>
  (operator === "Contains" || operator === "Starts with") &&
  value.endsWith("\\");
