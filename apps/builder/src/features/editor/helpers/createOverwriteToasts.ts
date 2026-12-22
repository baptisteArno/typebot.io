type OverwriteToast = { toastId: string; saveNumber: number };

// Saves can settle out of order. A toast holds the content of the save it
// comes from, so an earlier save never closes the toast of a later one.
export const createOverwriteToasts = (closeToast: (id: string) => void) => {
  const toasts = new Map<string, OverwriteToast>();
  return {
    set: (typebotId: string, toast: OverwriteToast) => {
      toasts.set(typebotId, toast);
    },
    closeUpToSave: (typebotId: string, saveNumber: number) => {
      const toast = toasts.get(typebotId);
      if (!toast) return { hasToastFromLaterSave: false };
      if (toast.saveNumber > saveNumber) return { hasToastFromLaterSave: true };
      closeToast(toast.toastId);
      toasts.delete(typebotId);
      return { hasToastFromLaterSave: false };
    },
  };
};
