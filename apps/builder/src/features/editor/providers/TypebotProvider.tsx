import { ORPCError } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { isDefined } from "@typebot.io/lib/utils";
import type {
  PublicTypebot,
  PublicTypebotV6,
} from "@typebot.io/typebot/schemas/publicTypebot";
import {
  type TypebotV6,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";
import { Router } from "next/router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { NotFoundPage } from "@/components/NotFoundPage";
import { useSelectionStore } from "@/features/graph/hooks/useSelectionStore";
import { areTypebotsEqual } from "@/features/publish/helpers/areTypebotsEqual";
import { convertPublicTypebotToTypebot } from "@/features/publish/helpers/convertPublicTypebotToTypebot";
import { isPublished as isPublishedHelper } from "@/features/publish/helpers/isPublished";
import { preventUserFromRefreshing } from "@/helpers/preventUserFromRefreshing";
import { useAutoSave } from "@/hooks/useAutoSave";
import { orpc, queryClient } from "@/lib/queryClient";
import { toast, toastManager } from "@/lib/toast";
import { createTypebotSaveTracker } from "../helpers/createTypebotSaveTracker";
import { mergeSavedTypebot } from "../helpers/mergeSavedTypebot";
import { updateTypebotIfStillOpen } from "../helpers/updateTypebotIfStillOpen";
import { useUndo } from "../hooks/useUndo";
import { type BlocksActions, blocksAction } from "./typebotActions/blocks";
import { type EdgesActions, edgesAction } from "./typebotActions/edges";
import { type EventsActions, eventsActions } from "./typebotActions/events";
import { type GroupsActions, groupsActions } from "./typebotActions/groups";
import { type ItemsActions, itemsAction } from "./typebotActions/items";
import {
  type VariablesActions,
  variablesAction,
} from "./typebotActions/variables";

const autoSaveTimeout = 15000;

type UpdateTypebotPayload = Partial<
  Pick<
    TypebotV6,
    | "theme"
    | "selectedThemeTemplateId"
    | "settings"
    | "publicId"
    | "name"
    | "icon"
    | "customDomain"
    | "resultsTablePreferences"
    | "isClosed"
    | "whatsAppCredentialsId"
    | "riskLevel"
  >
>;

export type SetTypebot = (
  newPresent: TypebotV6 | ((current: TypebotV6) => TypebotV6),
) => void;

const typebotContext = createContext<
  {
    typebot?: TypebotV6;
    publishedTypebot?: PublicTypebotV6;
    publishedTypebotVersion?: PublicTypebot["version"];
    currentUserMode: "guest" | "read" | "write";
    isPublished: boolean;
    isSavingLoading: boolean;
    save: (
      updates?: Partial<TypebotV6>,
      overwrite?: boolean,
    ) => Promise<"saved" | "unchanged" | "failed">;
    undo: () => void;
    redo: () => void;
    canRedo: boolean;
    canUndo: boolean;
    updateTypebot: (props: {
      updates: UpdateTypebotPayload;
      save?: boolean;
      overwrite?: boolean;
    }) => Promise<TypebotV6 | undefined>;
    restorePublishedTypebot: () => void;
  } & GroupsActions &
    BlocksActions &
    ItemsActions &
    VariablesActions &
    EdgesActions &
    EventsActions
  //@ts-expect-error
>({});

export const TypebotProvider = ({
  children,
  typebotId,
}: {
  children: ReactNode;
  typebotId?: string;
}) => {
  const setElementsCoordinates = useSelectionStore(
    (state) => state.setElementsCoordinates,
  );

  const {
    data: typebotData,
    isLoading: isFetchingTypebot,
    refetch: refetchTypebot,
    error: typebotError,
  } = useQuery(
    orpc.typebot.getTypebot.queryOptions({
      input: { typebotId: typebotId as string, migrateToLatestVersion: true },
      enabled: isDefined(typebotId),
      retry: 0,
    }),
  );

  const { data: publishedTypebotData, refetch: refetchPublishedTypebot } =
    useQuery(
      orpc.typebot.getPublishedTypebot.queryOptions({
        input: { typebotId: typebotId as string, migrateToLatestVersion: true },
        enabled:
          isDefined(typebotId) &&
          (typebotData?.currentUserMode === "read" ||
            typebotData?.currentUserMode === "write"),
      }),
    );

  const { mutateAsync: updateTypebot, status: updateTypebotStatus } =
    useMutation(
      orpc.typebot.updateTypebot.mutationOptions({
        meta: { hasOwnErrorToast: true },
        onSuccess: (_data, variables) => {
          if (!typebotId) return;
          refetchTypebot();
          if (variables.typebot.whatsAppCredentialsId === null)
            refetchPublishedTypebot();
        },
      }),
    );

  const typebot = typebotData?.typebot as TypebotV6;
  const publishedTypebot = (publishedTypebotData?.publishedTypebot ??
    undefined) as PublicTypebotV6 | undefined;
  const isReadOnly =
    typebotData &&
    ["read", "guest"].includes(typebotData?.currentUserMode ?? "guest");

  const [
    localTypebot,
    { redo, undo, flush, canRedo, canUndo, set: setLocalTypebot },
  ] = useUndo<TypebotV6>(undefined, {
    isReadOnly,
    onUndo: (t) => {
      setElementsCoordinates({
        groups: t.groups,
        events: t.events,
      });
    },
    onRedo: (t) => {
      setElementsCoordinates({
        groups: t.groups,
        events: t.events,
      });
    },
  });

  const openTypebotRef = useRef(localTypebot);
  openTypebotRef.current = localTypebot;
  const [saveTracker] = useState(() =>
    createTypebotSaveTracker(toastManager.close),
  );

  useEffect(() => {
    if (!typebot && isDefined(localTypebot)) {
      setLocalTypebot(undefined);
      setElementsCoordinates(undefined);
    }
    if (isFetchingTypebot || !typebot) return;
    if (
      typebot.id !== localTypebot?.id ||
      new Date(typebot.updatedAt).getTime() >
        new Date(localTypebot.updatedAt).getTime()
    ) {
      const isReload = typebot.id === localTypebot?.id;
      if (isReload) saveTracker.markReplacedOnScreen(typebot);
      // The cached typebot misses the edits of a pending or failed save.
      const typebotToOpen =
        (isReload ? undefined : saveTracker.reopenUnsavedTypebot(typebot.id)) ??
        typebot;
      setLocalTypebot({ ...typebotToOpen });
      setElementsCoordinates({
        groups: typebotToOpen.groups,
        events: typebotToOpen.events,
      });
      flush();
    }
  }, [
    flush,
    isFetchingTypebot,
    localTypebot,
    saveTracker,
    setElementsCoordinates,
    setLocalTypebot,
    typebot,
  ]);

  const saveTypebot = useCallback(
    async (updates?: Partial<TypebotV6>, overwrite?: boolean) => {
      if (!localTypebot || !typebot) return "failed";
      if (isReadOnly) return "unchanged";
      const typebotToSave = {
        ...localTypebot,
        ...updates,
      };
      if (!overwrite && areTypebotsEqual(typebot, typebotToSave)) {
        saveTracker.forgetEditsUndoneOnScreen(typebotToSave.id);
        return "unchanged";
      }
      const parsedTypebot = typebotV6Schema.safeParse(typebotToSave);
      if (!parsedTypebot.success) return "failed";
      const newParsedTypebot = parsedTypebot.data;
      const saveNumber = saveTracker.startSave(newParsedTypebot);
      try {
        setLocalTypebot(
          updateTypebotIfStillOpen(newParsedTypebot.id, (openTypebot) => {
            const wasEditedSince = !updates && openTypebot !== localTypebot;
            return wasEditedSince ? openTypebot : newParsedTypebot;
          }),
        );
        const { typebot } = await updateTypebot({
          typebotId: newParsedTypebot.id,
          typebot: newParsedTypebot,
          overwrite,
        });
        setLocalTypebot(
          updateTypebotIfStillOpen(typebot.id, (openTypebot) => {
            const mergedTypebot = mergeSavedTypebot({
              openTypebot,
              sentTypebot: newParsedTypebot,
              savedTypebot: typebot,
              lastSavedAt: saveTracker.getLastSavedAt(typebot.id),
            });
            const areOtherEditsReplaced =
              mergedTypebot === typebot &&
              !areTypebotsEqual(openTypebot, newParsedTypebot);
            if (areOtherEditsReplaced)
              saveTracker.markReplacedOnScreen(typebot);
            return mergedTypebot;
          }),
        );
        saveTracker.completeSave(saveNumber, typebot);
        // Reopening the bot shows this cache until it is fetched again.
        queryClient.setQueryData(
          orpc.typebot.getTypebot.queryKey({
            input: { typebotId: typebot.id, migrateToLatestVersion: true },
          }),
          (cached) =>
            cached && cached.typebot.updatedAt <= typebot.updatedAt
              ? { ...cached, typebot }
              : cached,
        );
        return "saved";
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : "Unknown error";
        const failedSave = saveTracker.failSave(
          saveNumber,
          newParsedTypebot.id,
        );
        if (failedSave === "missing from later saves")
          toast({
            title: `Could not save some changes to ${newParsedTypebot.name}`,
            description: errorMessage,
          });
        if (failedSave !== "latest") return "failed";
        const isConflict = isConflictError(error);
        const toastId = toast({
          ...(isConflict
            ? {
                title: "Could not update the typebot",
                description:
                  "We detected that the typebot was updated since you last saved it so we couldn't save your current changes. If it is not expected, we suggest you overwrite the changes.",
              }
            : {
                title: `Could not save ${newParsedTypebot.name}`,
                description: `${errorMessage}. Your latest changes are not saved yet.`,
              }),
          actionProps: {
            children: isConflict ? "Overwrite" : "Try again",
            onClick: () => {
              toastManager.close(toastId);
              const typebotToSaveAgain = saveTracker.pickTypebotToSaveAgain(
                newParsedTypebot.id,
                openTypebotRef.current,
              );
              if (!typebotToSaveAgain) return;
              return saveTypebot(typebotToSaveAgain, isConflict);
            },
          },
        });
        saveTracker.setFailureToast(newParsedTypebot.id, toastId);
        return "failed";
      }
    },
    [
      isReadOnly,
      localTypebot,
      saveTracker,
      setLocalTypebot,
      typebot,
      updateTypebot,
    ],
  );

  useAutoSave(
    {
      handler: saveTypebot,
      item: localTypebot,
      debounceTimeout: autoSaveTimeout,
    },
    [saveTypebot, localTypebot],
  );

  useEffect(() => {
    const handleSaveTypebot = () => {
      saveTypebot();
    };
    Router.events.on("routeChangeStart", handleSaveTypebot);
    return () => {
      Router.events.off("routeChangeStart", handleSaveTypebot);
    };
  }, [saveTypebot]);

  const isPublished = useMemo(
    () =>
      isDefined(localTypebot) &&
      isDefined(localTypebot.publicId) &&
      isDefined(publishedTypebot) &&
      isPublishedHelper(localTypebot, publishedTypebot),
    [localTypebot, publishedTypebot],
  );

  useEffect(() => {
    if (!localTypebot || !typebot || isReadOnly) return;
    if (!areTypebotsEqual(localTypebot, typebot)) {
      window.addEventListener("beforeunload", preventUserFromRefreshing);
    }

    return () => {
      window.removeEventListener("beforeunload", preventUserFromRefreshing);
    };
  }, [localTypebot, typebot, isReadOnly]);

  const updateLocalTypebot = async ({
    updates,
    save,
    overwrite,
  }: {
    updates: UpdateTypebotPayload;
    save?: boolean;
    overwrite?: boolean;
  }) => {
    if (!localTypebot || isReadOnly) return;
    const newTypebot = { ...localTypebot, ...updates };
    setLocalTypebot(newTypebot);
    if (save) await saveTypebot(newTypebot, overwrite);
    return newTypebot;
  };

  const restorePublishedTypebot = () => {
    if (!publishedTypebot || !localTypebot) return;
    setLocalTypebot(
      convertPublicTypebotToTypebot(publishedTypebot, localTypebot),
    );
  };

  if (typebotError instanceof ORPCError && typebotError.code === "NOT_FOUND")
    return <NotFoundPage resourceName="Typebot" />;
  return (
    <typebotContext.Provider
      value={{
        typebot: localTypebot,
        publishedTypebot,
        publishedTypebotVersion: publishedTypebotData?.version,
        currentUserMode: typebotData?.currentUserMode ?? "guest",
        isSavingLoading: updateTypebotStatus === "pending",
        save: saveTypebot,
        undo,
        redo,
        canUndo,
        canRedo,
        isPublished,
        updateTypebot: updateLocalTypebot,
        restorePublishedTypebot,
        ...groupsActions(setLocalTypebot as SetTypebot),
        ...blocksAction(setLocalTypebot as SetTypebot),
        ...variablesAction(setLocalTypebot as SetTypebot),
        ...edgesAction(setLocalTypebot as SetTypebot),
        ...itemsAction(setLocalTypebot as SetTypebot),
        ...eventsActions(setLocalTypebot as SetTypebot),
      }}
    >
      {children}
    </typebotContext.Provider>
  );
};

export const useTypebot = () => useContext(typebotContext);

const isConflictError = (error: unknown) =>
  error instanceof ORPCError && error.code === "CONFLICT";
