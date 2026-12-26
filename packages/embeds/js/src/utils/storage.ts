import type { StartChatResponse } from "@typebot.io/chat-api/schemas";
import { defaultSettings } from "@typebot.io/settings/constants";

const storageResultIdKey = "resultId";
const storageResultKeyKey = "resultKey";

export const getExistingResultIdFromStorage = (typebotId?: string) => {
  if (!typebotId) return;
  try {
    return (
      sessionStorage.getItem(`${storageResultIdKey}-${typebotId}`) ??
      localStorage.getItem(`${storageResultIdKey}-${typebotId}`) ??
      undefined
    );
  } catch {
    /* empty */
  }
};

export const setResultInStorage =
  (storageType: "local" | "session" = "session") =>
  (
    typebotId: string,
    { resultId, resultKey }: { resultId: string; resultKey?: string },
  ) => {
    try {
      const storage = getStorage(storageType);
      if (resultKey)
        storage.setItem(`${storageResultKeyKey}-${resultId}`, resultKey);
      storage.setItem(`${storageResultIdKey}-${typebotId}`, resultId);
    } catch {
      /* empty */
    }
  };

export const getResultKeyFromStorage = (resultId?: string) => {
  if (!resultId) return;
  try {
    return (
      sessionStorage.getItem(`${storageResultKeyKey}-${resultId}`) ??
      localStorage.getItem(`${storageResultKeyKey}-${resultId}`) ??
      undefined
    );
  } catch {
    /* empty */
  }
};

export const removeResultKeyFromStorage = (resultId: string) => {
  try {
    sessionStorage.removeItem(`${storageResultKeyKey}-${resultId}`);
    localStorage.removeItem(`${storageResultKeyKey}-${resultId}`);
  } catch {
    /* empty */
  }
};

export const getInitialChatReplyFromStorage = (
  typebotId: string | undefined,
) => {
  if (!typebotId) return;
  try {
    const rawInitialChatReply =
      sessionStorage.getItem(`typebot-${typebotId}-initialChatReply`) ??
      localStorage.getItem(`typebot-${typebotId}-initialChatReply`);
    if (!rawInitialChatReply) return;
    return JSON.parse(rawInitialChatReply) as StartChatResponse;
  } catch {
    /* empty */
  }
};
export const setInitialChatReplyInStorage = (
  initialChatReply: StartChatResponse,
  {
    typebotId,
    storage,
  }: {
    typebotId: string;
    storage?: "local" | "session";
  },
) => {
  try {
    const rawInitialChatReply = JSON.stringify(initialChatReply);
    getStorage(storage).setItem(
      `typebot-${typebotId}-initialChatReply`,
      rawInitialChatReply,
    );
  } catch {
    /* empty */
  }
};

export const setBotOpenedStateInStorage = () => {
  try {
    sessionStorage.setItem("typebot-botOpened", "true");
  } catch {
    /* empty */
  }
};

export const removeBotOpenedStateInStorage = () => {
  try {
    sessionStorage.removeItem("typebot-botOpened");
  } catch {
    /* empty */
  }
};

export const getBotOpenedStateFromStorage = () => {
  try {
    return sessionStorage.getItem("typebot-botOpened") === "true";
  } catch {
    return false;
  }
};

export const getStorage = (
  storage: "local" | "session" | undefined,
): typeof localStorage | typeof sessionStorage =>
  (storage ?? defaultSettings.general.rememberUser.storage) === "session"
    ? sessionStorage
    : localStorage;

export const wipeExistingChatStateInStorage = (typebotId: string) => {
  Object.keys(localStorage).forEach((key) => {
    if (key.startsWith(`typebot-${typebotId}`)) localStorage.removeItem(key);
  });
  Object.keys(sessionStorage).forEach((key) => {
    if (key.startsWith(`typebot-${typebotId}`)) sessionStorage.removeItem(key);
  });
};
