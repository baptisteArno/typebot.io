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
import { createOverwriteToasts } from "../helpers/createOverwriteToasts";
import { mergeSavedTypebot } from "../helpers/mergeSavedTypebot";
import { pickTypebotToOverwriteWith } from "../helpers/pickTypebotToOverwriteWith";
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
        onError: (error) => {
          if (isConflictError(error)) return;
          toast({
            title: "Error while updating typebot",
            description: error.message,
          });
        },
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
  const lastSavedAtRef = useRef<Date>(undefined);
  const typebotsBeingSavedRef = useRef(new Map<string, TypebotV6>());
  const saveCountRef = useRef(0);
  const [overwriteToasts] = useState(() =>
    createOverwriteToasts(toastManager.close),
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
      // When reopened before its save settles, the cached typebot is outdated.
      const typebotBeingSaved =
        typebot.id !== localTypebot?.id
          ? typebotsBeingSavedRef.current.get(typebot.id)
          : undefined;
      const typebotToOpen = typebotBeingSaved ?? typebot;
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
      if (!overwrite && areTypebotsEqual(typebot, typebotToSave))
        return "unchanged";
      const parsedTypebot = typebotV6Schema.safeParse(typebotToSave);
      if (!parsedTypebot.success) return "failed";
      const newParsedTypebot = parsedTypebot.data;
      const saveNumber = ++saveCountRef.current;
      try {
        setLocalTypebot(
          updateTypebotIfStillOpen(newParsedTypebot.id, () => newParsedTypebot),
        );
        typebotsBeingSavedRef.current.set(
          newParsedTypebot.id,
          newParsedTypebot,
        );
        const { typebot } = await updateTypebot({
          typebotId: newParsedTypebot.id,
          typebot: newParsedTypebot,
          overwrite,
        });
        setLocalTypebot(
          updateTypebotIfStillOpen(typebot.id, (openTypebot) =>
            mergeSavedTypebot({
              openTypebot,
              sentTypebot: newParsedTypebot,
              savedTypebot: typebot,
              lastSavedAt: lastSavedAtRef.current,
            }),
          ),
        );
        lastSavedAtRef.current = typebot.updatedAt;
        overwriteToasts.closeUpToSave(typebot.id, saveNumber);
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
        if (isConflictError(error) || overwrite) {
          const { hasToastFromLaterSave } = overwriteToasts.closeUpToSave(
            newParsedTypebot.id,
            saveNumber,
          );
          if (hasToastFromLaterSave) return "failed";
          const toastId = toast({
            title: "Could not update the typebot",
            description:
              "We detected that the typebot was updated since you last saved it so we couldn't save your current changes. If it is not expected, we suggest you overwrite the changes.",
            actionProps: {
              children: "Overwrite",
              onClick: () => {
                overwriteToasts.closeUpToSave(newParsedTypebot.id, saveNumber);
                return saveTypebot(
                  pickTypebotToOverwriteWith({
                    openTypebot: openTypebotRef.current,
                    conflictingTypebot: newParsedTypebot,
                    lastSavedAt: lastSavedAtRef.current,
                  }),
                  true,
                );
              },
            },
          });
          overwriteToasts.set(newParsedTypebot.id, { toastId, saveNumber });
        }
        return "failed";
      } finally {
        const isLatestSave =
          typebotsBeingSavedRef.current.get(newParsedTypebot.id) ===
          newParsedTypebot;
        if (isLatestSave)
          typebotsBeingSavedRef.current.delete(newParsedTypebot.id);
      }
    },
    [
      isReadOnly,
      localTypebot,
      overwriteToasts,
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
