const sessionStorageKey = (typebotId: string) => `resultId:${typebotId}`;

export const getExistingResultFromSession = (typebotId: string) => {
  try {
    return sessionStorage.getItem(sessionStorageKey(typebotId));
  } catch {
    /* empty */
  }
};

export const setResultInSession = (typebotId: string, resultId: string) => {
  try {
    return sessionStorage.setItem(sessionStorageKey(typebotId), resultId);
  } catch {
    /* empty */
  }
};
