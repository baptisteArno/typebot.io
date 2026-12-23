import type { TypebotV6 } from "@typebot.io/typebot/schemas/typebot";
import { areTypebotsEqual } from "@/features/publish/helpers/areTypebotsEqual";

type UnsavedTypebot = {
  saveNumber: number;
  typebot: TypebotV6;
  isOnScreen: boolean;
};

// Saves can settle out of order, and after the user left the bot. The latest
// save of a bot holds its current edits until it succeeds.
export const createTypebotSaveTracker = (closeToast: (id: string) => void) => {
  let saveCount = 0;
  const unsavedTypebots = new Map<string, UnsavedTypebot>();
  const firstSavesIncludedInLatest = new Map<string, number>();
  const lastSavedDates = new Map<string, Date>();
  const failureToastIds = new Map<string, string>();

  const isIncludedInLatestSave = (saveNumber: number, typebotId: string) =>
    saveNumber >= (firstSavesIncludedInLatest.get(typebotId) ?? 0);

  const closeFailureToast = (typebotId: string) => {
    const toastId = failureToastIds.get(typebotId);
    if (toastId) closeToast(toastId);
    failureToastIds.delete(typebotId);
  };

  return {
    startSave: (typebot: TypebotV6) => {
      const saveNumber = ++saveCount;
      const previous = unsavedTypebots.get(typebot.id);
      if (previous && !previous.isOnScreen)
        firstSavesIncludedInLatest.set(typebot.id, saveNumber);
      closeFailureToast(typebot.id);
      unsavedTypebots.set(typebot.id, {
        saveNumber,
        typebot,
        isOnScreen: true,
      });
      return saveNumber;
    },
    completeSave: (saveNumber: number, savedTypebot: TypebotV6) => {
      const { id, updatedAt } = savedTypebot;
      const lastSavedAt = lastSavedDates.get(id);
      if (!lastSavedAt || lastSavedAt < updatedAt)
        lastSavedDates.set(id, updatedAt);
      const latest = unsavedTypebots.get(id);
      if (!latest) return;
      if (latest.saveNumber === saveNumber) {
        unsavedTypebots.delete(id);
        return;
      }
      // Otherwise our own earlier save looks like a newer version.
      if (
        isIncludedInLatestSave(saveNumber, id) &&
        latest.typebot.updatedAt < updatedAt
      )
        latest.typebot = { ...latest.typebot, updatedAt };
    },
    failSave: (
      saveNumber: number,
      typebotId: string,
    ): "latest" | "included in a later save" | "missing from later saves" => {
      if (unsavedTypebots.get(typebotId)?.saveNumber === saveNumber)
        return "latest";
      return isIncludedInLatestSave(saveNumber, typebotId)
        ? "included in a later save"
        : "missing from later saves";
    },
    setFailureToast: (typebotId: string, toastId: string) => {
      failureToastIds.set(typebotId, toastId);
    },
    markReplacedOnScreen: (newTypebotOnScreen: TypebotV6) => {
      const latest = unsavedTypebots.get(newTypebotOnScreen.id);
      if (latest && !areTypebotsEqual(latest.typebot, newTypebotOnScreen))
        latest.isOnScreen = false;
    },
    forgetEditsUndoneOnScreen: (typebotId: string) => {
      if (!unsavedTypebots.get(typebotId)?.isOnScreen) return;
      unsavedTypebots.delete(typebotId);
      closeFailureToast(typebotId);
    },
    reopenUnsavedTypebot: (typebotId: string) => {
      const latest = unsavedTypebots.get(typebotId);
      if (latest) latest.isOnScreen = true;
      return latest?.typebot;
    },
    pickTypebotToSaveAgain: (
      typebotId: string,
      openTypebot: TypebotV6 | undefined,
    ) => {
      const latest = unsavedTypebots.get(typebotId);
      if (latest?.isOnScreen && openTypebot?.id === typebotId)
        return openTypebot;
      if (latest) latest.isOnScreen = true;
      return latest?.typebot;
    },
    getLastSavedAt: (typebotId: string) => lastSavedDates.get(typebotId),
  };
};
