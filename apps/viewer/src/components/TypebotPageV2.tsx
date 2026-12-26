import { isNotEmpty } from "@typebot.io/lib/utils";
import type { AnswerInput } from "@typebot.io/results/schemas/answers";
import { defaultSettings } from "@typebot.io/settings/constants";
import type { PublicTypebot } from "@typebot.io/typebot/schemas/publicTypebot";
import type { Typebot } from "@typebot.io/typebot/schemas/typebot";
import type { VariableWithValue } from "@typebot.io/variables/schemas";
import { TypebotViewer } from "bot-engine";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { upsertAnswerQuery } from "@/features/answers/queries/upsertAnswerQuery";
import { expiredConversationMessage } from "@/features/results/expiredConversationMessage";
import { createResultQuery } from "@/features/results/queries/createResultQuery";
import { updateResultQuery } from "@/features/results/queries/updateResultQuery";
import {
  getExistingResultFromSession,
  type StartedResult,
  setResultInSession,
} from "@/helpers/sessionStorage";
import { gtmBodyElement } from "@/lib/google-tag-manager";
import { ErrorPage } from "./ErrorPage";
import { SEO } from "./Seo";

export type TypebotPageProps = {
  publishedTypebot: Omit<PublicTypebot, "createdAt" | "updatedAt"> & {
    typebot: Pick<Typebot, "name" | "isClosed" | "isArchived" | "publicId">;
  };
  url: string;
};

export const TypebotPageV2 = (props: TypebotPageProps) => (
  <TypebotSession key={props.publishedTypebot.typebotId} {...props} />
);

const TypebotSession = ({ publishedTypebot, url }: TypebotPageProps) => {
  const { asPath, push } = useRouter();
  const [predefinedVariables, setPredefinedVariables] = useState<{
    [key: string]: string;
  }>();
  const [error, setError] = useState<Error | undefined>(undefined);
  const [result, setResult] = useState<StartedResult | undefined>();
  const [chatStarted, setChatStarted] = useState(false);

  useEffect(() => {
    const urlParams = new URLSearchParams(location.search);
    clearQueryParams();
    const predefinedVariables: { [key: string]: string } = {};
    urlParams.forEach((value, key) => {
      predefinedVariables[key] = value;
    });
    setPredefinedVariables(predefinedVariables);
    let active = true;
    initializeResult(() => active).then();
    const gtmId = publishedTypebot.settings.metadata?.googleTagManagerId;
    if (isNotEmpty(gtmId)) document.body.prepend(gtmBodyElement(gtmId));
    return () => {
      active = false;
    };
  }, []);

  const clearQueryParams = () => {
    const hasQueryParams = asPath.includes("?");
    if (
      hasQueryParams &&
      (publishedTypebot.settings.general?.isHideQueryParamsEnabled ??
        defaultSettings.general.isHideQueryParamsEnabled) !== false
    )
      push(asPath.split("?")[0], undefined, { shallow: true });
  };

  const initializeResult = async (isActive: () => boolean) => {
    const reuseResult =
      publishedTypebot.settings.general?.isNewResultOnRefreshEnabled !== true;
    const resultFromSession =
      reuseResult && getExistingResultFromSession(publishedTypebot.typebotId);
    if (resultFromSession) setResult(resultFromSession);
    else {
      const { error, data } = await createResultQuery(
        publishedTypebot.typebotId,
      );
      if (!isActive()) return;
      if (error) return setError(error);
      if (data?.hasReachedLimit)
        return setError(new Error("This bot is now closed."));
      if (!data?.writeKey)
        return setError(new Error(expiredConversationMessage));
      const result = { id: data.result.id, writeKey: data.writeKey };
      setResult(result);
      if (reuseResult) setResultInSession(publishedTypebot.typebotId, result);
    }
  };

  const handleNewVariables = async (variables: VariableWithValue[]) => {
    if (!result) return;
    const { error } = await updateResultQuery(result, { variables });
    if (error) setError(error);
  };

  const handleNewAnswer = async (
    answer: AnswerInput & { uploadedFiles: boolean },
  ) => {
    if (!result) return setError(new Error("Error: result was not created"));
    const { error } = await upsertAnswerQuery({
      ...answer,
      writeKey: result.writeKey,
    });
    if (error) setError(error);
    if (chatStarted) return;
    updateResultQuery(result, {
      hasStarted: true,
    }).then(({ error }) => (error ? setError(error) : setChatStarted(true)));
  };

  const handleCompleted = async () => {
    if (!result) return setError(new Error("Error: result was not created"));
    const { error } = await updateResultQuery(result, {
      isCompleted: true,
    });
    if (error) setError(error);
  };

  if (error) {
    return <ErrorPage error={error} />;
  }
  return (
    <div style={{ height: "100dvh" }}>
      <SEO
        url={url}
        typebotName={publishedTypebot.typebot.name}
        metadata={publishedTypebot.settings.metadata}
      />
      {result && (
        <TypebotViewer
          typebot={publishedTypebot}
          resultId={result.id}
          resultWriteKey={result.writeKey}
          predefinedVariables={predefinedVariables}
          onNewAnswer={handleNewAnswer}
          onCompleted={handleCompleted}
          onVariablesUpdated={handleNewVariables}
        />
      )}
    </div>
  );
};
