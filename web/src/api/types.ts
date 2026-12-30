/**
 * 共享 API 类型：直接基于 OpenAPI 生成物（./schema.gen + ./enums.gen）的薄别名，
 * 辅以客户端独有的错误类、BYOK 请求头、上传进度回调与状态守卫。
 */

import type { components } from "./schema.gen";
import {
    CHUNK_STATUSES,
    FEED_INTERVALS,
    FEED_SORTS,
    KIND_URL,
    REASONING_EFFORTS,
    STAGES,
    TARGET_LANGS,
    TASK_KINDS,
    TASK_STATUSES,
    TERMINAL_STATUSES,
} from "./enums.gen";

export * from "./enums.gen";

type S = components["schemas"];

export type PassageSpot = S["PassageSpot"];
export type PassageContext = S["PassageContext"];
// 暂时写在这里，等 review-library 生成的契约合进来就换成 S["PassageTable"]
export interface PassageTable {
    kind: "table" | "figure" | "algorithm" | "listing";
    name?: { en: string; zh: string };
    number: string;
    caption?: S["DocText"];
    table: S["DocTable"];
    gaps: { before: number; rows: number }[];
    quoted: number[];
    cells: {
        quote: number;
        number: string;
        row: number;
        cell: number;
        heads: { row: number; cell: number }[];
    }[];
}
export type InsightState = S["InsightState"];
export type InsightKept = S["InsightKept"];
export type InsightReading = S["InsightReading"];
export type InsightSection = S["InsightSection"];
export type InsightRequest = S["InsightRequest"];
export type InsightBrief = S["InsightBrief"];
export type InsightIndex = S["InsightIndex"];
export type InsightPace = S["InsightPace"];
export type InsightBatchRequest = S["InsightBatchRequest"];

// 探索：今日刊、画像、星图、提问与可视化块
export type Job = S["Job"];
export type Reason = S["Reason"];
export type PaperCard = S["PaperCard"];
export type Art = S["Art"];
export type Story = S["Story"];
export type Shelf = S["Shelf"];
export type Edition = S["Edition"];
export type TodayState = S["TodayState"];
export type TodayAction = S["TodayAction"];
export type Month = S["Month"];
export type Theme = S["Theme"];
export type Signals = S["Signals"];
export type Profile = S["Profile"];
export type ProfileAction = S["ProfileAction"];
export type FeedbackRequest = S["FeedbackRequest"];
export type SavedPapers = S["SavedPapers"];
export type RelatedPaper = S["RelatedPaper"];
export type PaperDetail = S["PaperDetail"];
export type AtlasNode = S["AtlasNode"];
export type AtlasEdge = S["AtlasEdge"];
export type AtlasCluster = S["AtlasCluster"];
export type AtlasGap = S["AtlasGap"];
export type Atlas = S["Atlas"];
export type AtlasState = S["AtlasState"];
export type AtlasAction = S["AtlasAction"];
export type AskQuote = S["AskQuote"];
export type AskStep = S["AskStep"];
export type AskTurn = S["AskTurn"];
export type AskThread = S["AskThread"];
export type AskRequest = S["AskRequest"];
export type AskSummary = S["AskSummary"];
export type AskSuggestion = S["AskSuggestion"];
export type AskList = S["AskList"];
/** 可以问的问题，和问题里那几篇论文的名片 */
export type AskIdeas = S["AskIdeas"];
export type FigureImage = S["FigureImage"];
export type PaperFigure = S["PaperFigure"];
export type PaperFigures = S["PaperFigures"];
// 重排阅读的整篇文档
export type ReadingDocument = S["ReadingDocument"];
export type DocBlock = S["DocBlock"];
export type DocInline = S["DocInline"];
export type DocSpan = S["DocSpan"];
export type DocText = S["DocText"];
export type DocReference = S["DocReference"];

export type Cite = S["Cite"];
export type Said = S["Said"];
export type ProseBlock = S["ProseBlock"];
export type StatsBlock = S["StatsBlock"];
export type BarsBlock = S["BarsBlock"];
export type LinesBlock = S["LinesBlock"];
export type ScatterBlock = S["ScatterBlock"];
export type HeatmapBlock = S["HeatmapBlock"];
export type TableBlock = S["TableBlock"];
export type FlowBlock = S["FlowBlock"];
export type TimelineBlock = S["TimelineBlock"];
export type TreeBlock = S["TreeBlock"];
export type PapersBlock = S["PapersBlock"];
export type QuoteBlock = S["QuoteBlock"];
export type CalloutBlock = S["CalloutBlock"];
export type EquationBlock = S["EquationBlock"];
export type ExplorerBlock = S["ExplorerBlock"];
export type FigureBlock = S["FigureBlock"];
export type Block = AskTurn["blocks"][number];
export type AgentName = TodayState["agent"];
export type AgentTrial = S["AgentTrial"];
export type AgentTrials = S["AgentTrials"];

// 翻译页：开始之前认出论文，进行中翻看校样
export type ArxivPaper = S["ArxivPaper"];
export type ArxivPapers = S["ArxivPapers"];
export type Proof = S["Proof"];
export type ProofPart = S["ProofPart"];
export type ProofSection = S["ProofSection"];

export type LibraryResponse = S["LibraryResponse"];
export type LibraryChange = S["LibraryChange"];
export type LibraryAction = S["LibraryAction"];
export type LibraryPaper = S["LibraryPaper"];
export type LibraryGroup = S["LibraryGroup"];
export type LibrarySection = S["LibrarySection"];
export type Hue = NonNullable<LibraryAction["hue"]>;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskStage = (typeof STAGES)[number];
export type TaskKind = (typeof TASK_KINDS)[number];
export type TargetLang = (typeof TARGET_LANGS)[number];
export type ChunkStatus = (typeof CHUNK_STATUSES)[number];
export type ReasoningEffort = "" | (typeof REASONING_EFFORTS)[number];

export type TaskCounters = S["TaskCounters"];
export type TaskError = S["TaskError"];
export type StageUsage = S["StageUsage"];
export type TaskUsage = S["TaskUsage"];
export type TaskOptions = S["TaskOptions"];
export type FrontMatterOptions = S["FrontMatterOptions"];
export type TaskSnapshot = S["TaskSnapshot"] &
    Pick<TaskListItem, "readable" | "last_read_at">;
export type TaskListItem = S["TaskListItem"];
export type TaskListResponse = S["TaskListResponse"];
export type TaskRow = TaskListItem | TaskSnapshot;

// ---------- 10-event SSE 帧 ----------
export type TaskEventFrame = S["TaskEventFrame"];
export type StageEvent = S["StageEventData"];
export type ChunkItem = S["ChunkEventItem"];
export type ChunkEvent = S["ChunkEventData"];
export type LogEvent = S["LogEventData"];
export type WarningEvent = S["WarningEventData"];
export type TaskErrorEvent = S["ErrorEventData"];
export type DoneStats = S["DoneStats"];
export type DoneEvent = S["DoneEventData"];
export type ResyncEvent = S["ResyncEventData"];
export type FixloopRound = S["FixloopRound"];
export type FixloopEvent = S["FixloopEventData"];
export type LogfixEvent = S["LogfixEventData"];

export type TranslateOptions = S["TranslateRequest"];
export type TranslateResponse = S["AcceptedResponse"];
export type SharePackResponse = S["SharePackResponse"];
export type SlimReport = S["SlimReport"];
export type StorageUsage = S["StorageResponse"];
export type GlossaryTerm = S["GlossaryTerm"];
export type GlossaryTable = S["GlossaryTable"];
export type TaskTrashResponse = S["TaskTrashResponse"];
export type LatexCutRequest = S["LatexCutRequest"];
export type LatexCutResponse = S["LatexCutResponse"];

export interface ByokHeaders {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    dialect?: string;
    idempotencyKey?: string;
}

export type FileKind = (typeof KIND_URL)[keyof typeof KIND_URL];
export const DB_TO_URL_KIND: Record<string, FileKind> = KIND_URL;
export type FileManifest = S["FileManifestResponse"];

// ---------- Reader & Dual ----------
export type Pos = S["Pos"];
export type RegionCoord = S["RegionCoord"];
export type AlignmentPair = S["AlignmentPair"];
export type AlignmentRegion = S["AlignmentRegion"];
export type Alignment = S["Alignment"];
export type ReadingState = S["ReadingState"];
export type ReadingSpot = S["ReadingSpot"];
export type ReaderInfo = S["ReaderInfoResponse"];
export type DualChunk = S["DualChunk"];
export type DualJson = S["DualJson"];
export type TaskChunkRow = S["TaskChunkRow"];
export type TaskChunksPage = S["TaskChunksPage"];
export type RetranslateChunkResponse = S["RetranslateChunkResponse"];

// ---------- Settings & Channels ----------
export type Settings = Partial<S["SettingsResponse"]> & S["SettingsPutRequest"];
export type ModelRuntime = S["ModelRuntime"];
export type ChannelRuntimeResponse = S["ChannelRuntimeResponse"];
export type ProbeModelReport = S["ModelProbeResult"];
export type ProbeReport = S["ProbeReport"];
export type ChannelModel = S["ModelEntry"];
export type Channel = S["PublicChannel"];
export type ChannelRoute = S["RouteConfig"];
export type ChannelWrite = S["ChannelInput"];
export type ChannelsView = S["ChannelsViewResponse"];
export type ChannelPreset = S["ChannelPresetItem"];
export type ChannelProbeReq =
    S["ChannelProbeByIdRequest"] | S["ChannelProbeBareRequest"];

// ---------- Health ----------
type LocalHealthResponse = S["LocalHealthResponse"];
type ServerHealthResponse = S["ServerHealthResponse"];
export type Health = LocalHealthResponse | ServerHealthResponse;

export function isLocalHealth(
    h: Health | null | undefined,
): h is LocalHealthResponse {
    return h != null && "compilers" in h && h.compilers != null;
}

// ---------- Discover & Refs ----------
export type DiscoverTopic = S["DiscoverTopic"];
export type DiscoverCategory = S["DiscoverCategory"];
export type Chart = S["Chart"];
export type ChartSort = (typeof FEED_SORTS)[number];
export type ChartSpan = (typeof FEED_INTERVALS)[number];
export type DiscoverHit = S["DiscoverHit"];
export type AxOverview = S["DiscoverOverviewResponse"];
export type RefLookupItem = S["RefLookupItem"];
export type RefMeta = S["RefMeta"];
export type RefsLookupResponse = S["RefsLookupResponse"];
export type KeptRef = S["KeptRef"];
export type KeptRefsResponse = S["KeptRefsResponse"];
export type Highlight = S["Highlight"];
export type HighlightsChange = S["HighlightsChange"];
export type HighlightsResponse = S["HighlightsResponse"];

// ---------- 客户端错误与状态守卫 ----------
export class ApiError extends Error {
    constructor(
        public status: number,
        public detail: string,
        public code?: string,
        public taskId?: string,
    ) {
        super(detail);
        this.name = "ApiError";
    }
}

export const errText = (e: unknown): string =>
    e instanceof Error ? e.message : String(e);

export const apiErrText = (e: unknown): string =>
    e instanceof ApiError ? e.detail : errText(e);

export type UploadProgress = (loaded: number, total: number) => void;

const TERMINAL: ReadonlySet<TaskStatus> = new Set(TERMINAL_STATUSES);

export function isTerminal(status: TaskStatus): boolean {
    return TERMINAL.has(status);
}

export function isFailed(status: TaskStatus): boolean {
    return isTerminal(status) && status !== "done";
}
