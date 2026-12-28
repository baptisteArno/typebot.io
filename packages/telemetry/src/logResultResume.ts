import { logs, SeverityNumber } from "@opentelemetry/api-logs";

type ResultResume = {
  typebotId: string;
  keyStatus: "valid" | "invalid" | "missing";
  isResultIdDerivedFromKey: boolean;
  hasOrigin: boolean;
};

const logger = logs.getLogger("@typebot.io/telemetry/result-resume");

export const logResultResume = ({
  typebotId,
  keyStatus,
  isResultIdDerivedFromKey,
  hasOrigin,
}: ResultResume) =>
  logger.emit({
    attributes: {
      "typebot.id": typebotId,
      "result.resume.key_status": keyStatus,
      "result.id_derived_from_key": isResultIdDerivedFromKey,
      "http.request.has_origin": hasOrigin,
    },
    // A log backend can drop new attributes once its field limit is reached.
    body: `Result resumed with ${keyStatus} key typebotId=${typebotId} isResultIdDerivedFromKey=${isResultIdDerivedFromKey} hasOrigin=${hasOrigin}`,
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
  });
