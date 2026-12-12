import { personInitials } from "@/ui/personInitials";
import { TripMembersSheet } from "@/features/day-feed/TripMembersSheet";
import { useServerParentTripPeople } from "@/features/people/ServerParentTripPeople";
import type { AddTravelerInput } from "@/features/people/AddTravelerSheet";
import {
  readTripPreparationSetupRepository,
  type TripPreparationSetup,
} from "@/data/repositories/tripPreparationSetupRepository";
import { shellShowsUpdates } from "./bottomBarVisibility";
import { formatUiNumber, t } from "@/ui/locale";
import { useUpdatesSignal } from "@/features/updates/useUpdatesSignal";
import { useUiLocale } from "@/ui/useUiLocale";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Alert } from "react-native";
import {
  router,
  useGlobalSearchParams,
  useLocalSearchParams,
  useNavigationContainerRef,
  usePathname,
} from "expo-router";
import { useTripView } from "@/features/day-feed/TripViewContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { useQueryClient } from "@tanstack/react-query";

import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { readCurrentLoginMethods } from "@/data/auth/linkAppleAccount";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { createDefaultAccountSwitchCoordinator } from "@/data/auth/defaultAccountSwitchCoordinator";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import type { AccountIdentity, AccountSignInMethod } from "@/domain/auth/localSession";

import { resetAccountTripStack } from "./tripShellNavigation";
import { AppNavigationMenu, type AppNavigationMenuItem } from "./AppNavigationMenu";
import {
  contextualMenuDestinations,
  selectedTripMenuId,
  maskEmail,
  accountSignInLabels,
  accountPresentationName,
  moduleReturnPath,
  type GlobalMenuModule,
} from "./globalMenuModel";

export function GlobalMenu({
  journeyId,
  module,
  nativeToolbar = false,
  guestLedger = false,
}: {
  journeyId?: string | null;
  module: GlobalMenuModule;
  nativeToolbar?: boolean;
  guestLedger?: boolean;
}) {
  useUiLocale();
  const params = useGlobalSearchParams<{ tripId?: string; view?: string }>();
  const pathname = usePathname();
  const rootNavigation = useNavigationContainerRef();
  const ownerParams = useLocalSearchParams<{ tripId?: string; view?: string }>();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const { quickActions, workingTrip } = useTripView();
  const [membersRead, setMembersRead] = useState<
    (TripPreparationSetup & { addGuestTraveler?: (input: AddTravelerInput) => Promise<void> }) | null
  >(null);
  const [membersVisible, setMembersVisible] = useState<{
    tripId: string;
    generation: number;
  } | null>(null);
  const membersRequest = useRef(0);
  // The hosted roster changes the global route while its Trip screen remains mounted.
  const ownerTripId = module === "TRIP"
    ? selectedTripMenuId("/trip", ownerParams)
    : module === "LEDGER"
      ? (journeyId || null)
      : null;
  const membersOwner = useMemo(
    () => ({ tripId: ownerTripId, generation }),
    [ownerTripId, generation],
  );
  const currentMembersOwner = useRef<typeof membersOwner | null>(membersOwner);
  useLayoutEffect(() => {
    currentMembersOwner.current = membersOwner;
    const requestLifetime = membersRequest;
    queueMicrotask(() => {
      if (currentMembersOwner.current !== membersOwner) return;
      setMembersRead(null);
      setMembersVisible(null);
    });
    return () => {
      currentMembersOwner.current = null;
      requestLifetime.current++;
    };
  }, [membersOwner]);
  const returnLease = useMemo(
    () => ({
      quickActions,
      tripId: params.tripId,
      view: params.view,
      pathname,
      generation,
    }),
    [quickActions, params.tripId, params.view, pathname, generation],
  );
  const currentReturn = useRef<typeof returnLease | null>(returnLease);
  useLayoutEffect(() => {
    currentReturn.current = returnLease;
    return () => {
      currentReturn.current = null;
    };
  }, [returnLease]);
  const queryClient = useQueryClient();
  const [identityRead, setIdentityRead] = useState<{
    generation: number;
    identity: AccountIdentity | null;
    profileName?: string | null;
    signInMethod?: AccountSignInMethod;
  } | null>(null);
  const currentIdentityRead = identityRead?.generation === generation ? identityRead : null;
  const identity = currentIdentityRead?.identity;
  const authActionIsCurrent = () => currentReturn.current === returnLease &&
    generation === getAccountGeneration();
  const [actor, setActor] = useState<{
    generation: number;
    journeyId: string | null;
    role: string | null;
  }>({ generation: -1, journeyId: null, role: null });
  const accountSwitch = useMemo(
    () =>
      createDefaultAccountSwitchCoordinator({
        clearInMemoryState: () => queryClient.clear(),
      }),
    [queryClient],
  );

  const [menu, setMenu] = useState({ visible: false, epoch: 0 });
  const menuEpoch = useRef(0);
  const [loginEmail, setLoginEmail] = useState<{
    generation: number;
    accountId: string;
    method: AccountSignInMethod;
    mask: string | null;
    epoch: number;
  } | null>(null);
  const accountId = identity?.userId;
  const signInMethod = currentIdentityRead?.signInMethod;
  useEffect(() => {
    if (!menu.visible || !accountId || !signInMethod) return;
    const controller = new AbortController();
    void readCurrentLoginMethods(controller.signal).then(snapshot => {
      if (!controller.signal.aborted && menu.epoch === menuEpoch.current &&
          generation === getAccountGeneration() && snapshot.currentMethod === signInMethod)
        setLoginEmail({
          generation, accountId, method: signInMethod, epoch: menu.epoch,
          mask: maskEmail(snapshot.currentMethodEmail ?? null),
        });
    }).catch(() => {
      if (!controller.signal.aborted && menu.epoch === menuEpoch.current &&
          generation === getAccountGeneration())
        setLoginEmail(null);
    });
    return () => controller.abort();
  }, [menu, accountId, generation, signInMethod]);

  useEffect(() => {
    let active = true;
    const current = () => active && generation === getAccountGeneration();
    void readCommittedLocalSession()
      .then(async (session) => {
        if (!current()) return;
        if (!session) {
          setIdentityRead({ generation, identity: null });
          return;
        }
        if (!session.identity) {
          setIdentityRead(null);
          return;
        }
        const method = session.signInMethod ? { signInMethod: session.signInMethod } : {};
        setIdentityRead({ generation, identity: session.identity, ...method });
        const identity = session.identity;
        void readLocalAccountDisplayName(identity.userId).then(profileName => {
          if (current()) setIdentityRead({ generation, identity, profileName, ...method });
        });
        try {
          const actorContext = journeyId
            ? await (
                await getDefaultLedgerReportingRepository()
              ).getActorContext(journeyId)
            : null;
          if (!current()) return;
          setActor({
            generation,
            journeyId: journeyId ?? null,
            role: actorContext?.role ?? null,
          });
        } catch {
          if (current())
            setActor({
              generation,
              journeyId: journeyId ?? null,
              role: null,
            });
        }
      })
      .catch(() => {
        if (current()) setIdentityRead(null);
      });
    return () => {
      active = false;
    };
  }, [journeyId, generation, pathname]);

  const contextItems = contextualMenuDestinations(module)
    .filter((destination) => !guestLedger || destination.label !== "My Ledger")
    .map<AppNavigationMenuItem>((destination) => ({
      icon:
        destination.label === "My Ledger" ? "list.bullet.rectangle" : "dollarsign.circle",
      label:
        destination.label === "My Ledger"
          ? t("navigation.myLedger")
          : t("navigation.currency"),
      onPress: () =>
        destination.label === "Currency" && journeyId
          ? router.push({ pathname: destination.path, params: { journeyId } } as never)
          : router.push(destination.path as never),
    }));
  const tripContextId = selectedTripMenuId(pathname, params);
  const hasTripItems = module === "TRIP" && !!tripContextId;
  const membersTripId = module === "LEDGER" ? ownerTripId : hasTripItems ? tripContextId : null;
  const membersCurrent =
    membersRead?.context.tripId === ownerTripId &&
    membersRead.context.generation === generation;
  const rosterVisible = !!ownerTripId && membersVisible?.tripId === ownerTripId &&
    membersVisible?.generation === generation && (membersRead === null || membersCurrent);
  const guestTraveler = membersCurrent ? membersRead.addGuestTraveler : undefined;
  const { onAddTraveler } = useServerParentTripPeople({
    tripId: ownerTripId ?? "",
    generation,
    setup: rosterVisible && membersCurrent && !guestLedger && !guestTraveler ? membersRead : null,
    onSetup: setMembersRead,
  });
  const isMembersOwner = () =>
    currentMembersOwner.current === membersOwner &&
    generation === getAccountGeneration();
  const openMembers = async () => {
    const request = ++membersRequest.current;
    const current = () =>
      currentReturn.current === returnLease &&
      isMembersOwner() &&
      request === membersRequest.current;
    if (!membersTripId || membersTripId !== ownerTripId || !current()) return;
    try {
      const repository = await readTripPreparationSetupRepository();
      if (!current()) return;
      const result = await repository.read(membersTripId);
      if (
        !current() ||
        result.context.tripId !== membersTripId ||
        result.context.generation !== generation
      )
        return;
      const { addGuestTraveler } = repository;
      if (addGuestTraveler && result.members.state === "AVAILABLE") {
        // The hosted roster changes the route. The owning Trip and request must still match.
        const rosterCurrent = () => isMembersOwner() && request === membersRequest.current;
        const saveGuest = async (input: AddTravelerInput) => {
          if (!rosterCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
          await addGuestTraveler(result.context, input);
          if (!rosterCurrent()) return;
          const latest = await repository.read(result.context.tripId);
          if (rosterCurrent() && latest.context.accountId === result.context.accountId &&
              latest.context.tripId === result.context.tripId && latest.context.generation === generation) {
            setMembersRead({ ...latest, addGuestTraveler: saveGuest });
          }
        };
        setMembersRead({ ...result, addGuestTraveler: saveGuest });
      } else setMembersRead(result);
      setMembersVisible({ tripId: membersTripId, generation });
    } catch {
      if (current()) {
        setMembersRead(null);
        setMembersVisible({ tripId: membersTripId, generation });
      }
    }
  };
  const tripItems: AppNavigationMenuItem[] = hasTripItems
    ? [
        {
          icon: "doc.text",
          label: t("tripHome.documents"),
          onPress: () => {
            if (
              currentReturn.current === returnLease &&
              generation === getAccountGeneration()
            )
              router.push({
                pathname: "/documents",
                params: { tripId: tripContextId!, scope: "TRIP", fromTripHome: "1" },
              });
          },
        },
        { icon: "photo", label: t("tripHome.photos"), disabled: true, onPress: () => {} },
      ]
    : [];
  const returnTo = moduleReturnPath(module);
  const showUpdates = Boolean(identity?.userId) &&
    !shellShowsUpdates(pathname, params, Boolean(workingTrip));
  // The fallback menu is personal. A remembered Trip must not add its cards here.
  const unreadUpdates = useUpdatesSignal(null, pathname, menu.visible && showUpdates);
  const count = unreadUpdates && unreadUpdates > 0
    ? formatUiNumber(unreadUpdates)
    : null;
  const sections: AppNavigationMenuItem[][] = [
    [
      ...(membersTripId
        ? [{
            icon: "person.2" as const,
            label: t("people.title"),
            onPress: () => { void openMembers(); },
          }]
        : []),
      ...(hasTripItems
        ? tripItems
        : [{
            icon: "doc.text" as const,
            label: t("tripHome.documents"),
            onPress: () => {
              if (
                currentReturn.current === returnLease &&
                generation === getAccountGeneration()
              )
                router.push({
                  pathname: "/documents",
                  params: workingTrip ? { tripId: workingTrip.tripId } : {},
                });
            },
          }]),
    ],
    ...(contextItems.length ? [contextItems] : []),
    ...(pathname === "/trip" &&
    !selectedTripMenuId(pathname, params) &&
    params.view !== "create"
      ? []
      : [
          [
            {
              icon: "suitcase",
              label: t("navigation.allTrips"),
              onPress: () => {
                const current = () =>
                  returnLease === currentReturn.current &&
                  generation === getAccountGeneration();
                if (!current()) return;
                const navigate = () => {
                  if (!current()) return;
                  router.navigate({
                    pathname: "/trip",
                    params: { view: "trips", tripId: "", date: "", zone: "" },
                  });
                };
                if (pathname === "/trip" && params.view === "create") {
                  Alert.alert(t("navigation.leaveTripSetup"), undefined, [
                    { text: t("actionIsland.stay"), style: "cancel" },
                    {
                      text: t("actionIsland.discard"),
                      style: "destructive",
                      onPress: navigate,
                    },
                  ]);
                  return;
                }
                const selectedTripId = selectedTripMenuId(pathname, params);
                if (
                  selectedTripId &&
                  quickActions?.tripId === selectedTripId &&
                  quickActions.generation === generation &&
                  quickActions.backToTrips
                )
                  quickActions.backToTrips();
                else navigate();
              },
            },
          ] as AppNavigationMenuItem[],
        ]),
    [
      ...(showUpdates
        ? [
            {
              icon: "tray" as const,
              label: t("updates.title"),
              badge: count ? {
                label: count,
                accessibilityHint: t("updates.unreadActionableBadge", { count }),
              } : undefined,
              onPress: () => router.navigate("/updates" as never),
            },
          ]
        : []),
      {
        icon: "gearshape",
        label: t("navigation.settings"),
        onPress: () => router.push("/settings" as never),
      },
    ],
    ...(identity
      ? [[
          {
            destructive: true,
            icon: "arrow.right",
            label: t("navigation.logOut"),
            onPress: () => {
              if (!authActionIsCurrent()) return;
              Alert.alert(t("navigation.logOutQuestion"), t("navigation.localDataRemains"), [
                { style: "cancel", text: t("common.cancel") },
                {
                  style: "destructive",
                  text: t("navigation.logOut"),
                  onPress: () => {
                    if (!authActionIsCurrent()) return;
                    void accountSwitch
                      .logout()
                      .then(() => {
                        if (getAccountGeneration() === generation + 1)
                          resetAccountTripStack(rootNavigation, true);
                      })
                      .catch(() =>
                        Alert.alert(
                          t("navigation.logOutFailed"),
                          t("navigation.pleaseTryAgain"),
                        ),
                      );
                  },
                },
              ]);
            },
          },
        ] satisfies AppNavigationMenuItem[]]
      : currentIdentityRead
        ? [[
            {
              icon: "person.crop.circle",
              label: t("navigation.signIn"),
              onPress: () => {
                if (authActionIsCurrent()) router.push("/foundation");
              },
            },
          ] satisfies AppNavigationMenuItem[]]
        : []),
  ];
  const role =
    actor.generation === generation && actor.journeyId === (journeyId ?? null)
      ? actor.role
      : null;
  const displayName = currentIdentityRead?.profileName ??
    (typeof identity?.displayName === "string" ? accountPresentationName(identity) : null);
  const verifiedMask = menu.visible && loginEmail?.epoch === menu.epoch && loginEmail.generation === generation &&
    loginEmail.accountId === accountId && loginEmail.method === signInMethod ? loginEmail.mask : null;
  const detail = [
    role ? t(role === "owner" ? "role.organizer" : "role.member") : null,
    verifiedMask ?? (signInMethod ? t(accountSignInLabels[signInMethod]) : null),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <AppNavigationMenu
        nativeToolbar={nativeToolbar}
        onVisibilityChange={(visible) => {
          setMenu({ visible, epoch: ++menuEpoch.current });
        }}
        identity={identity ? {
          primary: displayName || t("common.currentAccount"),
          initial: personInitials(displayName),
          secondary: detail || null,
        } : undefined}
        onIdentityPress={() => {
          if (authActionIsCurrent())
            router.push({ pathname: "/account", params: { returnTo } } as never);
        }}
        sections={sections}
      />
      <TripMembersSheet
        tripId={ownerTripId ?? undefined}
        visible={rosterVisible}
        members={membersCurrent ? membersRead.members : null}
        accountId={membersCurrent && !guestLedger && !guestTraveler ? membersRead.context.accountId : undefined}
        onSetup={setMembersRead}
        onAddTraveler={guestTraveler ?? onAddTraveler}
        onInvitePerson={
          membersCurrent && !guestLedger && !guestTraveler
            ? (personId) => {
                if (isMembersOwner())
                  router.push({
                    pathname: "/directed-invite",
                    params: { tripId: membersRead.context.tripId, personId },
                  });
              }
            : undefined
        }
        onClose={() => {
          if (!isMembersOwner()) return;
          membersRequest.current++;
          setMembersVisible(null);
          setMembersRead(null);
        }}
      />
    </>
  );
}
