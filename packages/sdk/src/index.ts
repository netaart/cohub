export {
  RUNTIME_PROTOCOL_VERSION, RUNTIME_MAX_FRAME_BYTES, RUNTIME_RECOVERY_BATCH_SIZE, RUNTIME_CONTROL_FEATURES, runtimeCommandSchema, runtimeEventSchema, runtimeReadySchema,
  MODEL_THINKING_LEVELS, PROMPT_CACHE_TTLS, isModelThinkingLevel, supportedThinkingLevels, clampThinkingLevel, thinkingLevelMapFor, findRuntimeModel, runtimeCapabilitiesSchema, runtimeHelloCapabilities, runtimeLimitsSchema, usageLimitsSchema, leadingCommand, currentUsagePercent, usageResetIso, usagePercent, runtimeServiceTierSchema, RUNTIME_MAX_SERVICE_TIERS,
  APPROVAL_MODES, approvalModeSchema, isApprovalMode, supportsApprovalMode, resolveRuntimeServiceTier, STANDARD_SERVICE_TIER,
  contextToPiMessages, selectRuntimeContextMessages, isLocalHarness, resolveHarness, harnessLabel, assertHarnessAccess, USAGE_CREDENTIALS, baseUrlHost,
  LOCAL_HARNESSES, LOCAL_HARNESS_SPECS, harnessSchema, localHarnessSchema,
  fingerprintProjectionTurns, isProjectionCompaction, isProjectionPendingGeneration, projectNativeMessageMeta, projectNativeSession, serializeProjection, serializeProjectionRecords, trimProjectionTurnsToCompaction, projectionContextMessage,
  RUNTIME_ARCHIVE_SEGMENT_BYTES, RUNTIME_EXECUTION_RESOLVED_CODE, NATIVE_STOP_CONFIRMATION_REQUIRED, harnessArchiveIndexSchema, validateArchiveBoundary,
  runtimeCatalogRefreshSchema, nativeTurnCompleteSchema, TURN_MAX_REQUESTS, nativeTurnProgressSchema, nativeIngestTurnSchema, nativeRuntimeEventSchema, runtimeNativeStopSchema, runtimeNativeTaskStopSchema, runtimeApprovalDecisionSchema, runtimeApprovalSchema, approvalDecisionSchema, APPROVAL_DECISIONS, NATIVE_INGEST_MAX_TURNS, NATIVE_TASK_OUTPUT_MAX, NATIVE_TASK_COMMAND_MAX, NATIVE_TASK_CWD_MAX, SETTLED_TURN_STATUSES, NATIVE_SYNC_SOURCE, isNativeClientTurn,
} from "@cohub/protocol";
export type {
  ApprovalMode, ContentBlock, HarnessKind, HarnessCommand, HarnessCommands, RuntimeLimits, UsageLimits, UsageWindow, UsageCredential, LocalHarness, LocalHarnessSpec, RuntimeCapabilities, RuntimeClient, RuntimeModel, RuntimeCommand, RuntimeContext, RuntimePendingExecution,
  RuntimeContextMessage, RuntimeTurnInput, RuntimeTurnUserMessage, RuntimeMessage, RuntimeExecutionEvent, RequestMetric, HarnessArchive,
  CanonicalProjectionMessage, CanonicalProjectionTurn, NativeProjection, ProjectionCursor, ProjectionInput, ProjectionRecord, ProjectionTarget, ProjectionWarning,
  RuntimeStatus, RuntimeSessionRecoveryStatus, RuntimeStopConfirmation, HarnessArchiveIndex, RuntimeArchiveSegment, RuntimeArchiveUpload, RuntimeArchivePage,
  RuntimeTraceContext, MessageToolCallsFile, SessionTurnRecord, StoredIntermediateMessage, StoredToolCall, TurnIntermediateMessagesFile,
  NativeTurnMessage, NativeTurnComplete, NativeTurnMessagesResult, NativeTurnProgress, NativeRuntimeEvent, NativeIngest, NativeIngestTurn, NativeCaller, NativeTrigger, NativeTask, NativeTaskKey, NativeTaskResult, NativeTasksResult, NativeIngestResult, NativeKnownResult, RuntimeNativeStop, RuntimeNativeTaskStop, RuntimeApproval, RuntimeApprovalDecision, SessionApproval, ApprovalDecision,
} from "@cohub/protocol";
export { buildViewportContentBlock } from "@cohub/protocol";
export { GIFT_MESSAGE_MAX_LENGTH, giftClaimPath } from "@cohub/protocol";
export { isUserAppFilter, isUserCronJobFilter, USER_APP_FILTERS, USER_CRONJOB_FILTERS } from "@cohub/protocol";
export type { UserAppFilter, UserCronJobFilter } from "@cohub/protocol";
export {
  buildUserMentionMarkdown,
  INBOX_UNREAD_CAP,
  isNotificationChannel,
  isNotificationKind,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DEFAULTS,
  NOTIFICATION_KINDS,
  notificationPath,
  notificationTag,
  USER_MENTION_URI_PREFIX,
} from "@cohub/protocol";
export type {
  InboxItem,
  InboxListResponse,
  InboxReadTarget,
  InboxSummary,
  Notice,
  NotificationActor,
  NotificationChannel,
  NotificationChannelSettings,
  NotificationConfig,
  NotificationKind,
  NotificationPayloads,
  NotificationPreferences,
  NotificationPreferencesPatch,
  NotificationPushMessage,
  PushTargetInput,
  PushTransport,
} from "@cohub/protocol";
export type { InboxChangedEvent, NotificationSentEvent } from "@cohub/protocol/realtime";
export { BYOK_LOGIN_METHODS, BYOK_PROVIDER_KINDS, BYOK_PROVIDER_NAME_PATTERN, BYOK_USAGE_WINDOW_DAYS, isByokProviderKind } from "@cohub/protocol";
export type {
  ByokGrant,
  ByokLogin,
  ByokLoginInput,
  ByokLoginMethod,
  ByokLoginState,
  ByokModel,
  ByokProvider,
  ByokProviderKind,
  ByokProviderKindInfo,
  ByokProviders,
  ByokProviderStatus,
  ByokProvidersResponse,
  ByokSharedProvider,
  ByokUsage,
  ByokUser,
} from "@cohub/protocol";
export type { ByokProvidersChangedEvent } from "@cohub/protocol/realtime";
export { CONNECTION_AUTHORIZATION_PARAM, CONNECTION_ERROR_CODES, CONNECTION_ERROR_PARAM, CONNECTION_NAME_MAX_LENGTH, CONNECTOR_CHANNELS, CONNECTOR_IDS, connectionTitle, isChannelConnectorId, isConnectorId, SPACE_CHANNEL_ERROR_CODES } from "@cohub/protocol";
export type {
  Connection,
  ConnectionActionResponse,
  ConnectionActivity,
  ConnectionAuthorization,
  ConnectionAuthorizationInput,
  ConnectionAuthorizationStatus,
  ConnectionChannel,
  ConnectionChat,
  ConnectionCreateInput,
  ConnectionErrorCode,
  ConnectionHealthEvent,
  ConnectionSession,
  ConnectionsResponse,
  ConnectionStatus,
  ConnectionUpdateInput,
  Connector,
  ConnectorAction,
  ConnectorActionEffect,
  ConnectorField,
  ConnectorId,
  ChannelConnectorId,
  SpaceChannel,
  SpaceChannelInput,
} from "@cohub/protocol";
export type { ConnectionsChangedEvent, ConnectionsHealthChangedEvent, SpaceChannelsChangedEvent } from "@cohub/protocol/realtime";
export type {
  ViewportAppContext, ViewportBoardContext, ViewportBoardPlayhead, ViewportContext, ViewportFileContext, ViewportMediaContext, ViewportMediaMark, ViewportPortContext, ViewportSelectedNode, ViewportVisibleRect,
} from "@cohub/protocol";
export { CohubHttpClient, createHttpClient } from "./http.js";
export { BillingApi } from "./apis/billing.js";
export { CohubClient, createCohubClient } from "./client.js";
export { WebsocketClient, createWebsocketClient } from "./websocket.js";
export type { WebsocketClientState } from "./websocket.js";
export { VoiceApi, VoiceInputClient, createVoiceInputClient } from "./voice-input.js";
export { UsersApi } from "./apis/users.js";
export { AppsApi } from "./apis/apps.js";
export { DesktopCommandsApi } from "./apis/desktop-commands.js";
export { SpaceDisplaysApi } from "./apis/displays.js";
export { DisplayConnection, connectDisplay } from "./display-session.js";
export type { ConnectDisplayOptions, DisplayConnectionState, DisplayConnectionStats } from "./display-session.js";
export { compileDisplayPlan, DISPLAY_ACTION_TYPES, DISPLAY_ELEMENT_REF_PATTERN, DISPLAY_HANDOVER_DEFAULT_MS, DISPLAY_HANDOVER_MAX_MS, DISPLAY_HANDOVER_WAIT_MS, DISPLAY_ELEMENT_ROLES, DISPLAY_RECORDINGS_DIR, DISPLAY_SYSTEM_ACTIONS, DISPLAY_TURNS_DIR, DisplayActionError, displayRecordingDir, normalizeDisplayPoint } from "@cohub/protocol";
export type {
  DisplayAction,
  DisplayActParams,
  DisplayActResult,
  DisplayActStep,
  DisplayActStepResult,
  DisplayActStop,
  DisplayActStopped,
  DisplayActivity,
  DisplayAgentPointer,
  DisplayApp,
  DisplayApps,
  DisplayHandoverInfo,
  DisplayHandoverParams,
  DisplayHandoverResult,
  DisplayHandoverState,
  DisplayCapture,
  DisplayCaptureParams,
  DisplayCursor,
  DisplayElement,
  DisplayFocus,
  DisplayInfo,
  DisplayInputEvent,
  DisplayKind,
  DisplayList,
  DisplayLoggedStep,
  DisplayPlanLog,
  DisplayPlatform,
  DisplayPointerKind,
  DisplayRecorder,
  DisplayRecording,
  DisplayRecordingMeta,
  DisplaySession,
  DisplayStopNext,
  DisplayStepTarget,
  DisplaySystemAction,
  DisplayTarget,
  DisplayTree,
  DisplayTreeParams,
  DisplayUntil,
  DisplayViewer,
  DisplayVirtualStart,
  DisplayWindow,
  DisplayWindows,
  RtcIceServer,
  RtcIceServers,
} from "@cohub/protocol";
export type { CreateDesktopCommandInput, WaitForDesktopCommandOptions } from "./apis/desktop-commands.js";
export { AppSurfaceApi } from "./app-surface.js";
export type { AppSurfaceHandler, AppSurfaceHandlerContext } from "./app-surface.js";
export {
  formatAppRef,
  isAppId,
  parseAppRef,
  AppRefParseError,
} from "./app-ref.js";
export type { ParsedAppRef, AppPublicRef } from "./app-ref.js";
export { isUuid } from "@cohub/protocol/identifiers";
export { LIKE_RESOURCE_TYPES, LIKED_LABEL_SYSTEM_KEY, isLikeResourceType } from "@cohub/protocol";
export type { LikeResourceType } from "@cohub/protocol";
export { readTurnSpeech, SPEECH_CONFIG_PATH } from "@cohub/protocol";
export { readTurnHooksMeta, PROMPT_HOOK_EVENT, PLATFORM_HOOKS_DIR } from "@cohub/protocol";
export type { PromptHookContext, PromptHookField, PromptHookInput, PromptHookRequest, PromptHookRun, TurnHooksMeta } from "@cohub/protocol";
export type { SpeakTurnResponse, SpeechConfig, SpeechVoice, TurnSpeech, TurnSpeechSegment } from "@cohub/protocol";
export { parseSpaceRef } from "./space-ref.js";
export { estimateColdResend } from "./prompt-cache.js";
export type { ColdResendEstimate, ColdResendTurn } from "./prompt-cache.js";
export { HOME_SPACE_SLUG } from "@cohub/protocol/public-identifiers";
export { SESSION_ARCHIVED_LABEL_SYSTEM_KEY } from "@cohub/protocol/model";
export {
  batchUploadEntries,
  LIKE_STICKER_MAX_EDGE,
  LIKE_STICKER_MAX_FILE_BYTES,
  UPLOAD_ERROR_BATCH_TOO_LARGE,
  UPLOAD_ERROR_FILE_TOO_LARGE,
  UPLOAD_ERROR_RATE_LIMITED,
  UPLOAD_ERROR_TOO_MANY_FILES,
  UPLOAD_MAX_BATCH_BYTES,
  UPLOAD_MAX_BATCH_FILES,
  UPLOAD_MAX_FILE_BYTES,
} from "@cohub/protocol";
export { isSpaceFsSymlink, isTextMime, mimeTypeForPath } from "@cohub/protocol/fs";
export { symlinkOf, symlinkReadError } from "./apis/space-file-reads.js";
export type { GetSpaceFileOptions, SpaceFile } from "./apis/space-file.js";
export type { SpaceRef } from "./space-ref.js";
export { AppCommerceApi } from "./apis/app-commerce.js";
export { AppRealtimeApi, AppRoom } from "./apis/app-realtime.js";
export { RoomsApi } from "./apis/rooms.js";
export type { RoomCreated, RoomEvent, RoomEvents, RoomEventsQuery, RoomInvite, RoomView } from "./apis/rooms.js";
export { AppRoomRtc, AppRtcChannel, AppRtcError } from "./apis/app-room-rtc.js";
export type {
  AppRtcCandidate,
  AppRtcChannelOptions,
  AppRtcErrorCode,
  AppRtcLocalTrack,
  AppRtcMessage,
  AppRtcPeerEvent,
  AppRtcRemoteTrack,
  AppRtcState,
  AppRtcTrackInput,
} from "./apis/app-room-rtc.js";
export type { AppRtcDelivery, AppRtcPublication, AppRtcQuality } from "@cohub/protocol/rtc";
export { APP_DEVICES } from "@cohub/protocol/app-devices";
export type { AppDevice, AppDevicesStatus } from "@cohub/protocol/app-devices";
export type { RtcTransportStats } from "./rtc/index.js";
export { ReferencesApi } from "./apis/references.js";
export { InboxApi } from "./apis/inbox.js";
export { NotificationsApi } from "./apis/notifications.js";
export { ReferralsApi } from "./apis/referrals.js";
export { GiftsApi } from "./apis/gifts.js";
export { buildSpaceInvitePath, buildSpacePath } from "./apis/invitations.js";
export type { BuildSpaceInvitePathInput, BuildSpacePathInput } from "./apis/invitations.js";
export type { ReferenceResourceSelector } from "./apis/references.js";
export type { AppAuthorizationRequest } from "./app-runtime.js";
export type { AppAuthorizationResult, AppAuthorizationTarget, AppAuthorizationGrant } from "@cohub/protocol";
export { ParentBridgeTransport, PopupBrokerTransport, OriginBrokerTransport, AppRuntimeError, AppRuntimeApi, createOriginAppResolver, createSlugAppIdResolver, createAppRuntime, resolveAppTransport } from "./app-runtime.js";
export type { AppContextChangedListener, AppDiagnostic, AppDiagnosticListener, AppIdResolver, AppRuntimeAppResolver, AppRuntimeResolvedApp, AppRuntimeInvocationContext, AppRuntimeModeConfig, AppRuntimeRequestOptions, AppRuntimeShellContext, AppRuntimeTransport, AppRuntimeConfigureRequest, AppRuntimeAnchor, AppRuntimeRect } from "./app-runtime.js";
export { attachAppEmbed } from "./app-embed.js";
export { AppWindowApi, applyAppAppearance } from "./app-window.js";
export type { AppDropEvent, AppDropHandler, AppDropPoint, AppDropResource, AppDropResourceType, AppLaunch, AppWindowState } from "./app-window.js";
export { APP_APPEARANCE_TOKENS, appAppearanceVar } from "@cohub/protocol/app-runtime";
export type { AppAppearance, AppAppearanceToken, AppRuntimeHaptic, AppWindowStatus } from "@cohub/protocol/app-runtime";
export type { AppEmbedAttachOptions, AppEmbedHandle, AppEmbedShell } from "./app-embed.js";
export type { AppNavigationCall, AppNavigationLaunch, AppNavigationOpenMessage, AppNavigationOpenResponse, AppNavigationTarget } from "@cohub/protocol/app-navigation";
export { readAppCheckoutState } from "./app-checkout.js";
export { createAppBridgeCore } from "./app-bridge-core.js";
export type { AppBridgeAuthorizationContext, AppBridgeCore, AppBridgeCoreConfig, AppBridgeCoreApp, AppBridgeDialogState, AppBridgeDiagnostic, AppAuthorizeRequest, AppAuthorizeSpaceOption, AppCheckoutStarted, AppPurchaseRequest, AppBridgeGetAccessToken, AppBridgeGetViewerUuid, AppBridgeRequestSignIn, AppPromotionAttributionContext } from "./app-bridge-core.js";
export { normalizeSpacePickerQuery, orderSpacePickerItems, filterSpacePickerItems, selectSpacePickerItems } from "./space-picker.js";
export type { SpacePickerFilter, SpacePickerItem, SpacePickerOptions } from "./space-picker.js";
export { clearGrantedAppScopes, hasGrantedAppScopes, setGrantedAppScopes } from "./app-grant-cache.js";
export { SessionPatchReducer, createSessionPatchReducer } from "./session-patch-reducer.js";
export {
  SessionGenerationStreamClient,
  createSessionGenerationStreamClient,
  parseAssistantMessageCommit,
} from "./session-generation-stream.js";
export {
  BILLING_ACCESS_BLOCKED_ERROR_CODE,
  FEATURE_NOT_ENTITLED_ERROR_CODE,
  extractBillingPayload,
  isBillingAccessBlockedCode,
  isBillingAccessBlockedError,
  isFeatureNotEntitledError,
  isHttpErrorCode,
} from "./http-error.js";
export { HttpError, joinApiUrl, matchesUnauthorizedErrorToken, sanitizeAccessToken } from "./transport.js";
export {
  LocalWorkspaceRpcError,
  LocalWorkspaceUnavailableError,
  localWorkspaceHttpError,
  loopbackWorkspace,
  type LocalWorkspace,
  type LocalWorkspaceMethod,
  type LocalWorkspacePutOptions,
  type LocalWorkspaceResolver,
  type LocalWorkspaceTransport,
} from "./local-workspace.js";
export {
  COHUB_SOURCE_HEADER,
  COHUB_SOURCE_HEADER_NAMES,
  hasRequestSourceIdentity,
  isRequestSourceClientId,
  isRequestSourceEmpty,
  isRequestSourceUuid,
  mergeRequestSourceIntoMeta,
  normalizeRequestSource,
  parseRequestSourceFromHeaders,
  readRequestSourceFromEnv,
  REQUEST_SOURCE_VIA_MAX_LENGTH,
  requestSourceToHeaders,
  resolveRequestSourceChannel,
} from "@cohub/protocol/provenance";
export { canForkTurn, isAgentTurn, normalizeSessionTurnOrigin, readReplyStatus, readSentTurns, readSessionTurnOrigin, readSessionTurnReply } from "@cohub/protocol/model";
export type { SentTurnRef, SessionTurnOrigin, SessionTurnOriginKind, SessionTurnReply, SessionTurnReplyMode, SessionTurnReplyStatus } from "@cohub/protocol/model";
export {
  APP_SESSION_SOURCES,
  getSessionInitiatorLabelSystemKey,
  getSessionSourceLabelSystemKey,
  isSessionInitiator,
  isSessionSourceKey,
  readSessionInitiator,
  readTurnInitiator,
  resolveSessionSourceKey,
  SESSION_INITIATOR_LABEL_SYSTEM_KEY_PREFIX,
  SESSION_INITIATORS,
  SESSION_SOURCE_KEYS,
  SESSION_SOURCE_LABEL_SYSTEM_KEY_PREFIX,
  SESSION_SOURCE_NAMES,
  sessionAwaitsApproval,
  sessionSourceForHostPlatform,
} from "@cohub/protocol/model";
export type { SessionInitiator, SessionPendingApproval, SessionSourceKey } from "@cohub/protocol/model";
export type { RequestSource, RequestSourceVia } from "@cohub/protocol/provenance";
export {
  GENERATION_CATEGORIES,
  GenerationPolicyError,
  assertGenerationRequestAllowedByPolicy,
  decodeGenerationPolicy,
  encodeGenerationPolicy,
  filterDiscoverableGenerationModels,
  filterGenerationDeclarationsByPolicy,
  findGenerationModelPolicy,
  generationModelCategory,
  getAllowedGenerationModelIds,
  groupGenerationModelsByCategory,
  isGenerationModelHidden,
  normalizeGenerationPolicy,
  parseGenerationPolicyFromEnv,
} from "@cohub/protocol/generation";
export type {
  GenerationCategory,
  GenerationCategoryGroup,
  GenerationModelPolicy,
  GenerationModelVisibility,
  GenerationParameterConstraint,
  GenerationPolicy,
  GenerationUsageBilling,
} from "@cohub/protocol/generation";
export type { RawHttpResponse } from "./transport.js";
export {
  COHUB_ENVIRONMENTS,
  getCohubContext,
  normalizeBaseUrl,
  normalizeVoiceInputWebsocketUrl,
  normalizeWebsocketUrl,
  resolveApiBaseUrl,
  resolveCohubEnvironment,
  resolveExecutionAppId,
  resolveExecutionToken,
  resolveVoiceInputWebsocketUrl,
  resolveWebBaseUrl,
  resolveWebsocketUrl,
} from "./environment.js";
export type { CohubClientOptions, Fetch, HttpTraceContext, UnauthorizedContext } from "./transport.js";
export type { CohubContext, CohubEnvironment, CohubExecutionContext, CohubRuntimeKind } from "./environment.js";
export type { TaskWaitOptions } from "./apis/tasks.js";
export type {
  VoiceInputCallbacks,
  VoiceInputClientOptions,
  VoiceInputCreateOptions,
  VoiceInputEvent,
} from "./voice-input.js";
export type {
  SessionPatchApplyInput,
  SessionPatchApplyResult,
  SessionPatchState,
  SessionPatchStatus,
} from "./session-patch-reducer.js";
export type {
  AssistantMessageCommit,
  GenerationStreamCommitEvent,
  GenerationStreamErrorEvent,
  GenerationStreamEvent,
  GenerationStreamFinalizedEvent,
  GenerationStreamIntermediateMessage,
  GenerationStreamLifecycleEvent,
  GenerationStreamOutOfSyncEvent,
  GenerationStreamStateEvent,
  GenerationStreamSubscribeOptions,
  GenerationStreamSubscriptionHandlers,
  GenerationStreamTurnUpdatedEvent,
} from "./session-generation-stream.js";
export * from "./types.js";
export {
  generationOutputSource,
  isActiveGenerationTask,
  toGenerationTaskView,
  type GenerationOutputType,
  type GenerationTaskOutput,
  type GenerationTaskView,
} from "./generation-task.js";
export type {
  BoardAwarenessGesture,
  BoardAwarenessItemPreview,
  BoardAwarenessPlayback,
  BoardAwarenessStateUpdate,
  BoardAwarenessUpdate,
  ChannelEnvelope,
  LabelAssignmentsUpdatedEvent,
  RealtimeServerEvent,
  RealtimeSessionFork,
  SessionCreatedEvent,
} from "@cohub/protocol/realtime";
export type {
  RealtimeAppRecord,
  RealtimeAppVersionRecord,
  AppVersionPublishedEvent,
} from "@cohub/protocol/realtime";
export type { MediaFacts, ResolvedFile, ResolveFileOptions } from "./media.js";
export type {
  OpenSpaceFileOptions,
  ResolveSpaceFileOptions,
  SessionEventName,
  SessionSubscriptionHandlers,
  SpaceEventName,
  SpaceFileSaveSource,
  SpaceFileStream,
  SpaceSandboxRecord,
  SpaceTurnListOptions,
  WaitForSpaceFsCopyOptions,
  WebSocketConnectionState,
} from "./apis/spaces.js";
export type { SpaceListOptions, SpaceListPage } from "./types.js";
export type {
  RealtimeRoomDescriptor,
  RealtimeRoomEvent,
  RealtimeRoomHistory,
  RealtimeRoomHistoryEvent,
  RealtimeRoomMember,
} from "@cohub/protocol/realtime";
export type { Actor, ActorKind, ActorModel } from "@cohub/protocol/provenance";
export type {
  AppRoomAdmissionResponse,
  AppRoomCreateInput,
  AppRoomEvent,
  AppRoomEventMap,
  AppRoomHistory,
  AppRoomInvite,
  AppRoomPublishResult,
  AppRoomState,
} from "./apis/app-realtime.js";
export {
  SpacePublicFilesApi,
  SpaceWebhooksApi,
  spaceFileSaveSource,
} from "./apis/spaces.js";
export { clearFileUrlCache } from "./apis/space-file-url-store.js";
export { BoardClient, BoardsApi, claimBoardCaches, readBoardId } from "./board/client/index.js";
export type {
  BoardAwarenessUpdatedEvent,
  BoardChangedEvent,
  BoardClientOptions,
  BoardEventName,
  BoardPlaybackChangedEvent,
  BoardReplicaLease,
  BoardReplicaLeaseOptions,
  BoardSubscriptionHandlers,
  BoardSyncResult,
  BoardViewer,
} from "./board/client/index.js";
export type { SpaceWebhookListItem, SpaceWebhookTriggerResponse } from "@cohub/protocol";
export {
  BOARD_COLOR_TOKENS,
  BOARD_ITEM_TYPES,
  BoardPatchSchema,
  BoardTrackSchema,
  BoardAnimationSchema,
  parseBoardDocument,
  parseBoardItem,
} from "@cohub/protocol";
export type { CreatePublicAssetUploadInput, CreatePublicAssetUploadResponse, PublicAssetMimeType, PublicAssetPurpose, PublicAssetUploadProgress, PublicAssetUploadProtocol, StoredPublicAssetResponse, UploadAppSourceInput, UploadBoardPreviewInput, UploadChatAttachmentInput, UploadChatImageAttachmentInput, UploadGenerationInputInput, UploadPublicAssetInput } from "./apis/public-assets.js";
export type { AppActionRunResponse, AppAuthorizeResponse, AppContent, AppContentDownload, AppCreateInput, AppDetailResponse, AppExtractedPageMeta, AppGetResponse, AppMeta, AppPresentationMeta, AppPromotionCreateInput, AppPromotionEventResponse, AppPromotionProvider, AppPromotionProviderStatus, AppPromotionRecord, AppPromotionStatsResponse, AppPublicOwnerRecord, AppPublicSpaceRecord, AppRecord, AppResolveResponse, AppSessionResponse, AppStatus, AppTargetType, AppUpdateInput, AppVersionRecord, AppViewerGrantRecord, AppViewSource, AppViewStatsResponse, AppVisibility, PublicAppVersionSummary } from "./apis/apps.js";
export type {
  PublicFileCreateUploadInput,
  PublicFileCreateUploadResponse,
  PublicFileListEntry,
  PublicFileListResponse,
  PublicFileUploadEntryInput,
  PublicFileUploadPlanEntry,
  PublicFileUrlResponse,
  AppArtifactDescriptor,
  AppArtifactDownloadDescriptor,
  AppArtifactManifest,
  AppArtifactManifestFile,
  AppBoardArtifactManifest,
  AppBoardAsset,
  AppContentKind,
  AppVersionSource,
  AppDomainDnsRecord,
  AppDomainErrorCode,
  AppDomainListResponse,
  AppDomainRecord,
  AppDomainRemovedReason,
  AppDomainStatus,
} from "@cohub/protocol";
export { APP_DOMAIN_PRICE_USD, normalizeAppDomainHostname } from "@cohub/protocol";
export {
  defaultDesktopCommandTimeoutMs,
  isTerminalDesktopCommandStatus,
  isDesktopCallMethod,
  parseDesktopCommand,
  resolveOpenSurface,
  DESKTOP_COMMAND_ACCEPT_TIMEOUT_MS,
  DESKTOP_COMMAND_DEFAULT_TIMEOUT_MS,
  DESKTOP_COMMAND_OPEN_TIMEOUT_MS,
  DESKTOP_COMMAND_MAX_TIMEOUT_MS,
  DESKTOP_COMMAND_PAYLOAD_MAX_BYTES,
  DESKTOP_COMMAND_PENDING_TTL_SECONDS,
  DESKTOP_COMMAND_SETTLEMENT_GRACE_SECONDS,
  DESKTOP_COMMAND_TERMINAL_TTL_SECONDS,
  DESKTOP_COMMAND_VERSION,
} from "@cohub/protocol/desktop-command";
export type {
  DesktopCommand,
  DesktopCommandDispatchedPayload,
  DesktopCommandError,
  DesktopFileTarget,
  DesktopCommandRecord,
  DesktopCommandStatus,
  DesktopOpenCommand,
  DesktopSurface,
  DesktopTarget,
  DesktopAppTarget,
  DesktopCall,
} from "@cohub/protocol/desktop-command";
export {
  buildAppSurfaceRequest,
  parseAppSurfaceReady,
  parseAppSurfaceResponse,
  APP_COMPOSER_CHIP_CONTENT_MAX_BYTES,
  APP_COMPOSER_CHIP_KEY_MAX_LENGTH,
  APP_COMPOSER_CHIP_LABEL_MAX_LENGTH,
  APP_SURFACE_READY_TIMEOUT_MS,
  APP_SURFACE_REQUEST_TIMEOUT_MS,
} from "@cohub/protocol/app-surface";
export type {
  AppComposerChip,
  AppSurfaceReadyMessage,
  AppSurfaceResponseMessage,
} from "@cohub/protocol/app-surface";
export type { AppCommerceCheckoutStatus, AppCommerceCreditConsumeResponse, AppCommerceCreditConsumeStatus, AppCommerceEntitlement, AppCommerceEntitlementsResponse, AppCommerceOrder, AppCommerceProductResolveResponse, AppCommercePurchaseResponse } from "./apis/app-commerce.js";
export type { AppJoinSpaceResult, AppRuntimeCheckoutState, AppRuntimeCheckoutStatus, AppRuntimeContext } from "./app-runtime.js";

// ── Legacy aliases ────────────────────────────────────────────────────────────
// The work-era names stay exported so existing SDK consumers keep compiling.
// Wire payloads are unchanged; only the names are deprecated. These aliases
// are removed in the next breaking SDK version.

// Classes and functions: deprecated aliases are defined next to their
// canonical implementations.
export { WorkCommerceApi } from "./apis/app-commerce.js";
export { WorkRealtimeApi, WorkRoom } from "./apis/app-realtime.js";
export { UiCommandsApi } from "./apis/desktop-commands.js";
export { WorkSurfaceApi } from "./app-surface.js";
export {
  AppRuntimeApi as WorkRuntimeApi,
  createAppRuntime as createWorkRuntime,
  resolveAppTransport as resolveWorkTransport,
  createSlugAppIdResolver as createSlugWorkIdResolver,
} from "./app-runtime.js";
export { createAppBridgeCore as createWorkBridgeCore } from "./app-bridge-core.js";
export {
  parseWorkRef,
  formatWorkRef,
  isWorkId,
  WorkRefParseError,
} from "./app-ref.js";

// Types: deprecated aliases defined beside the canonical shapes.
export type {
  ParsedWorkRef,
  WorkPublicRef,
} from "./app-ref.js";
export type {
  WorkAuthorizeResponse,
  WorkContent,
  WorkContentDownload,
  WorkCreateInput,
  WorkDetailResponse,
  WorkExtractedPageMeta,
  WorkGetResponse,
  WorkMeta,
  WorkPresentationMeta,
  WorkPromotionCreateInput,
  WorkPromotionEventResponse,
  WorkPromotionProvider,
  WorkPromotionProviderStatus,
  WorkPromotionRecord,
  WorkPromotionStatsResponse,
  WorkPublicOwnerRecord,
  WorkPublicSpaceRecord,
  WorkRecord,
  WorkResolveResponse,
  WorkSessionResponse,
  WorkStatus,
  WorkTargetType,
  WorkUpdateInput,
  WorkVersionRecord,
  WorkViewSource,
  WorkViewStatsResponse,
  WorkVisibility,
} from "./apis/apps.js";
export type {
  WorkCommerceCheckoutStatus,
  WorkCommerceCreditConsumeResponse,
  WorkCommerceCreditConsumeStatus,
  WorkCommerceEntitlement,
  WorkCommerceEntitlementsResponse,
  WorkCommerceOrder,
  WorkCommerceProductResolveResponse,
  WorkCommercePurchaseResponse,
} from "./apis/app-commerce.js";
export type {
  CreateUiCommandInput,
  WaitForUiCommandOptions,
  UiCommand,
  UiCommandError,
  UiCommandRecord,
  UiCommandStatus,
} from "./apis/desktop-commands.js";
export type {
  WorkRoomAdmissionResponse,
  WorkRoomCreateInput,
  WorkRoomEvent,
  WorkRoomEventMap,
  WorkRoomPublishResult,
  WorkRoomState,
} from "./apis/app-realtime.js";
export type {
  AppBridgeAuthorizationContext as WorkBridgeAuthorizationContext,
  AppBridgeCore as WorkBridgeCore,
  AppBridgeCoreConfig as WorkBridgeCoreConfig,
  AppBridgeCoreApp as WorkBridgeCoreWork,
  AppBridgeDialogState as WorkBridgeDialogState,
  AppAuthorizeRequest as WorkAuthorizeRequest,
  AppCheckoutStarted as WorkCheckoutStarted,
  AppPurchaseRequest as WorkPurchaseRequest,
  AppBridgeGetAccessToken as WorkBridgeGetAccessToken,
  AppBridgeGetViewerUuid as WorkBridgeGetViewerUuid,
  AppBridgeRequestSignIn as WorkBridgeRequestSignIn,
  AppPromotionAttributionContext as WorkPromotionAttributionContext,
} from "./app-bridge-core.js";
export type {
  AppIdResolver as WorkIdResolver,
  AppRuntimeInvocationContext as WorkRuntimeInvocationContext,
  AppRuntimeModeConfig as WorkRuntimeModeConfig,
  AppRuntimeRequestOptions as WorkRuntimeRequestOptions,
  AppRuntimeTransport as WorkRuntimeTransport,
  AppRuntimeCheckoutState as WorkRuntimeCheckoutState,
  AppRuntimeCheckoutStatus as WorkRuntimeCheckoutStatus,
  AppRuntimeContext as WorkRuntimeContext,
} from "./app-runtime.js";
export type { AppSurfaceHandler as WorkSurfaceHandler, AppSurfaceHandlerContext as WorkSurfaceHandlerContext } from "./app-surface.js";
export type {
  RealtimeAppRecord as RealtimeWorkRecord,
  RealtimeAppVersionRecord as RealtimeWorkVersionRecord,
  AppVersionPublishedEvent as WorkVersionPublishedEvent,
} from "@cohub/protocol/realtime";
export type {
  AppArtifactDescriptor as WorkArtifactDescriptor,
  AppArtifactDownloadDescriptor as WorkArtifactDownloadDescriptor,
  AppArtifactManifest as WorkArtifactManifest,
  AppArtifactManifestFile as WorkArtifactManifestFile,
  AppBoardArtifactManifest as WorkBoardArtifactManifest,
  AppBoardAsset as WorkBoardAsset,
  AppContentKind as WorkContentKind,
} from "@cohub/protocol";
export type { PublicUserWorkItem } from "./types.js";
