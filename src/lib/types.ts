import type { Tracker, TrackerValues } from './trackers';
import { DEFAULT_TRACKERS } from './trackers';
export type ID = string;

export type Cover = 'blue' | 'teal' | 'green' | 'amber' | 'rose' | 'purple' | 'grey';

export interface Project {
  id: ID;
  name: string;
  emoji: string;
  cover: Cover;
  status: string;
  startDate: string | null; // YYYY-MM-DD
  dueDate: string | null;
  dueTime: string | null; // HH:MM
  tags: string[];
  isInbox: boolean;
  /** archive is a flag, separate from status, so unarchiving keeps the status */
  archived: boolean;
  sort: number;
  isSample: boolean;
  createdAt: string;
}

export interface Step { id: string; title: string; done: boolean }
/** one stretch of timer work: start, end (null while it runs) */
export interface WorkSession { s: string; e: string | null }
export interface ReEstimate { at: string; addMin: number }

export type Reflection = 'none' | 'needed' | 'done' | 'dismissed';

/** Repeat rule (stored in tasks.repeat, jsonb). Finishing a repeating task creates the next one.
 *  days: weekdays for weekly rules, 0 = Monday … 6 = Sunday. nextId: the occurrence this one created. */
export interface Repeat {
  freq: 'day' | 'week' | 'month';
  every: number;
  days?: number[];
  /** monthly: day of the month (1–31, or -1 = last day). Older rules without it use the due date's day */
  monthDay?: number;
  nextId?: ID | null;
}

export interface Onboarding {
  /** finished or skipped the welcome */
  done?: boolean;
  doneAt?: string;
  /** the Getting started card on My Day */
  checklist?: 'hidden';
  /** one-time page tips already shown */
  seen?: Record<string, boolean>;
  /** "watch the intro again" */
  replay?: boolean;
  replayAt?: string;
}

export interface Task {
  id: ID;
  projectId: ID | null;
  title: string;
  status: string;
  dueDate: string | null;
  dueTime: string | null;
  estimateMin: number | null;
  reEstimates: ReEstimate[];
  myDayDate: string | null;
  remindAt: string | null;
  remindedAt: string | null;
  steps: Step[];
  note: string;
  elapsedMs: number;
  runStartedAt: string | null;
  /** last time the timer was paused (decides which paused timer the Now card shows) */
  pausedAt: string | null;
  firstStartedAt: string | null;
  finishedAt: string | null;
  /** when you plan to work on it (Timeline); the planned length is the estimate. Separate from the due date. */
  plannedStart: string | null;
  /** timer sessions, logged from the Timeline release on; older tasks have [] */
  sessions: WorkSession[];
  reflection: Reflection;
  snoozeUntil: string | null;
  sort: number;
  isSample: boolean;
  createdAt: string;
  /** null = doesn't repeat */
  repeat: Repeat | null;
  /** Planner: last planned day when a task is spread over a few days (myDayDate is the first). null = one day */
  planEnd: string | null;
}

export interface Entry {
  id: ID;
  body: string;
  whenAt: string;
  tags: string[];
  taskIds: ID[];
  /** Ladders: habits this entry is about */
  habitIds: ID[];
  trackerValues: TrackerValues;
  isSample: boolean;
  createdAt: string;
}

/** Ladders (Settings → Experimental): a habit with levels, from the 2-minute version up to the full thing. */
export interface HabitLevel { id: ID; name: string; detail: string }
export interface Habit {
  id: ID;
  name: string;
  emoji: string;
  /** build a habit, or break one (levels are then how well you held back) */
  kind: 'build' | 'break';
  /** lowest first: levels[0] is level 1 */
  levels: HabitLevel[];
  /** weekdays it's for: 0 = Monday … 6 = Sunday */
  days: number[];
  archived: boolean;
  sort: number;
  createdAt: string;
  /** 'levels': a ladder of levels. 'simple': just on or off (one level) */
  mode: 'levels' | 'simple';
  /** 0 = on the chosen weekdays. 1–7 = that many times a week, on any days */
  weeklyTarget: number;
  /** what the "missed it" button says, e.g. "Skipped workout". Empty = a default for build / break */
  skipLabel: string;
}
/** one per habit per day: the level reached (0 = didn't do it) */
export interface HabitLog { id: ID; habitId: ID; day: string; level: number; note: string; createdAt: string }

export type BlockKind = 'meeting' | 'lunch' | 'break' | 'travel' | 'other';
/** an activity: non-task time on the Timeline (meetings, lunch, breaks, travel…). Its note is also a journal entry. */
export interface TimeBlock {
  id: ID;
  title: string;
  kind: BlockKind;
  startAt: string;
  endAt: string;
  note: string;
  createdAt: string;
}

export interface Notif {
  id: ID;
  kind: 'reminder' | 'reflection' | 'over' | 'info';
  title: string;
  body: string;
  taskId: ID | null;
  readAt: string | null;
  createdAt: string;
}

export type Tone = 'neutral' | 'grey' | 'secondary' | 'blue' | 'green' | 'purple' | 'amber' | 'red';

/** myDay: 'show' = always a group in My Day, 'hide' = never; unset = core statuses always, others only when used */
export interface StatusDef { name: string; tone: Tone; note?: string; myDay?: 'show' | 'hide' }

export interface JournalDefaults {
  overEstimate: string;
  late: string;
  review: string;
  manual: string;
  fromTask: string;
}

export interface NotifPrefs {
  taskReminder: boolean;
  estimateUsedUp: boolean;
  reflectionReminder: boolean;
  overNudge: boolean;
  finishToast: boolean;
  bellBadge: boolean;
  sound: boolean;
  quietOutsideWorkDay: boolean;
}

export interface Area { id: string; name: string; emoji?: string }
export interface MyDayView { id: string; name: string; areas: string[]; projects: string[] }

export interface Settings {
  /** areas of life (PARA): each project can belong to one. Kept in settings, no table needed. */
  areas?: Area[];
  /** project id → area id */
  projectAreas?: Record<string, string>;
  /** My Day views (tabs, like Notion's): each shows only some areas and/or projects. "All" is built in. */
  myDayViews?: MyDayView[];
  /** hide the built-in "All" tab (it can't be deleted) */
  myDayAllHidden?: boolean;
  /** task filters that stay until you clear them (My Day, Planner…), by page */
  savedFilters?: Record<string, { statuses: string[]; due: 'overdue' | 'today' | 'week' | null; projects: string[]; myDay: boolean; areas?: string[] }>;
  /** task reflections: ask "what happened?" when a task runs over or finishes late (Settings → Journal). Default on. */
  reflections?: boolean;
  workStart: string; // HH:MM
  workEnd: string;
  projectDefaultTags: string[];
  journalDefaults: JournalDefaults;
  taskStatuses: StatusDef[];
  projectStatuses: StatusDef[];
  projectTags: string[];
  journalTags: string[];
  notif: NotifPrefs;
  myDayView: 'list' | 'board' | 'timeline';
  /** task rows: show project, dates, due and estimate only on hover (default) or always */
  rowDetails?: 'hover' | 'always';
  /** phone rows: which details sit on the one quiet line under the title, in this order */
  rowFields?: RowFieldPref[];
  /** Settings → Experimental: personal features that go beyond time tracking. Read with ijConfig(). */
  experimental?: { intervalJournal?: Partial<IntervalJournal>; ladders?: boolean };
  /** phones: the 4 tabs kept in the bottom bar when there are more than 5 places (the rest live under More) */
  navPins?: string[];
  /** timers count down from the estimate (default) or up towards it */
  timerDirection?: 'down' | 'up';
  /** Timeline: show the plan, what actually happened, or both */
  timelineMode?: 'plan' | 'actual' | 'both';
  projectsView: 'list' | 'gallery' | 'board';
  journalView: 'calendar' | 'list';
  lastReflectionPrompt?: string; // YYYY-MM-DD
  trackers: Tracker[];
  checkinRemind: string | null; // HH:MM
  lastCheckinPrompt?: string;
  /** check-in tracker shown as a colour strip on Journal calendar days */
  calendarTracker?: string | null;
  /** colour theme; 'system' follows the device */
  theme?: 'light' | 'dark' | 'system';
  /** colour theme (src/lib/accents.ts); purple when unset */
  accent?: string;
  /** first-run journey state (src/features/onboarding.tsx); unset for people who started before it existed */
  onboarding?: Onboarding;
}

export type RowField = 'timer' | 'project' | 'due' | 'estimate' | 'steps' | 'planned' | 'status' | 'repeat' | 'remind';
export interface RowFieldPref { id: RowField; on: boolean }
export const DEFAULT_ROW_FIELDS: RowFieldPref[] = [
  { id: 'timer', on: true }, { id: 'project', on: true }, { id: 'due', on: true }, { id: 'estimate', on: true },
  { id: 'steps', on: false }, { id: 'planned', on: false }, { id: 'status', on: false }, { id: 'repeat', on: false }, { id: 'remind', on: false },
];
/** saved order first; details added in later versions join at the end with their default */
export function rowFields(s: Pick<Settings, 'rowFields'>): RowFieldPref[] {
  const saved = (s.rowFields ?? []).filter(f => DEFAULT_ROW_FIELDS.some(d => d.id === f.id));
  return [...saved, ...DEFAULT_ROW_FIELDS.filter(d => !saved.some(f => f.id === d.id))];
}

/** The alarm clock method (once called the interval journal): every hour or at set times, write what you did and what's next. */
export type ExtraMode = 'off' | 'ask' | 'must';
export interface IJField { id: string; title: string; prompt: string; minWords: number; required: boolean; /** journal tag for this question's answers (unset: the method's tag, "Interval") */ tag?: string }
export interface IntervalJournal {
  on: boolean;
  /** minutes between check-ins; 0 = at the set times */
  every: number;
  from: string; // HH:MM, first check-in of the day
  to: string;   // HH:MM, last one
  times: string[]; // HH:MM, when every = 0
  days: number[]; // 0 = Monday … 6 = Sunday
  /** notify: a notification. alarm (Android app): rings, fills the screen */
  style: 'notify' | 'alarm';
  /** alarm: can't leave the check-in until it's done */
  strict: boolean;
  /** alarm: seconds without typing before it goes back to the alarm screen */
  idleSec: number;
  sound: boolean;
  vibrate: boolean;
  headline: string;
  fields: IJField[];
  checkin: ExtraMode;
  overRun: ExtraMode;
  /** retired 2 Dec: became a question tagged Mistake (kept so old settings still load) */
  mistake: ExtraMode;
  /** habits (Ladders) not yet logged today */
  ladders: ExtraMode;
  /** a row that opens today's timeline, to add activities (lunch, travel…) and fix times. 'must' isn't offered. */
  timeline?: ExtraMode;
  /** journal tag the answers are saved with */
  tag: string;
  /** trackers asked at every check-in (ids) */
  trackers: string[];
  /** can't save until every tracker above has a value */
  /** old all-or-nothing switch; used only while requiredTrackers is unset */
  trackersRequired: boolean;
  /** which of the method's trackers must be answered (like each question's Required) */
  requiredTrackers?: string[];
  /** also show the (silent) check-in on computers and the web. The phone app is the one that rings. */
  computer: boolean;
  /** written by the phone app so other devices can say whether the alarm is set (not a setting) */
  phone?: IJPhoneStatus;
}
export interface IJPhoneStatus {
  /** 'native': the phone app can ring. 'old': a phone app too old to have the alarm */
  app: 'native' | 'old';
  /** next ring (ms), 0 if none */
  next: number;
  /** when the phone last reported (ms) */
  at: number;
  /** permissions the alarm still needs */
  missing: string[];
}
export const DEFAULT_IJ: IntervalJournal = {
  on: false, every: 60, from: '08:00', to: '22:00', times: ['13:00', '17:00', '21:00'], days: [0, 1, 2, 3, 4, 5, 6],
  style: 'notify', strict: false, idleSec: 60, sound: true, vibrate: true,
  headline: 'Time to check in',
  fields: [
    { id: 'did', title: 'What did you do this hour?', prompt: 'Be honest. Drifted? Say so.', minWords: 10, required: true },
    { id: 'next', title: 'What will you do next hour?', prompt: 'One clear thing.', minWords: 5, required: true },
  ],
  checkin: 'ask', overRun: 'ask', mistake: 'off', ladders: 'ask', timeline: 'ask', tag: 'Interval', trackers: [], trackersRequired: false, computer: false,
};
export function ijConfig(s: Pick<Settings, 'experimental'>): IntervalJournal {
  const v = s.experimental?.intervalJournal ?? {};
  return { ...DEFAULT_IJ, ...v, fields: v.fields?.length ? v.fields : DEFAULT_IJ.fields, days: v.days ?? DEFAULT_IJ.days, times: v.times ?? DEFAULT_IJ.times, trackers: v.trackers ?? [] };
}

export const DEFAULT_SETTINGS: Settings = {
  workStart: '09:00',
  workEnd: '18:00',
  projectDefaultTags: ['Work'],
  journalDefaults: { overEstimate: 'Task delay', late: 'Task delay', review: 'Task delay', manual: '', fromTask: '' },
  taskStatuses: [
    { name: 'Not started', tone: 'neutral', note: 'Default for new tasks' },
    { name: 'In progress', tone: 'blue', note: 'Set when you press ▶' },
    { name: 'Done', tone: 'green', note: 'Set when you tick a task. Choosing it doesn’t tick the task.' },
    { name: 'Archived', tone: 'grey', note: 'Hidden from My Day' },
  ],
  projectStatuses: [
    { name: 'Backlog', tone: 'grey' },
    { name: 'Not started', tone: 'neutral' },
    { name: 'In progress', tone: 'blue' },
    { name: 'Done', tone: 'green' },
  ],
  projectTags: ['Work', 'Personal', 'Graphic design', 'Motion design'],
  journalTags: ['Task delay', 'Mistake', 'Lesson', 'Idea', 'Win'],
  notif: {
    taskReminder: true,
    estimateUsedUp: true,
    reflectionReminder: true,
    overNudge: false,
    finishToast: true,
    bellBadge: true,
    sound: false,
    quietOutsideWorkDay: true,
  },
  myDayView: 'list',
  rowFields: DEFAULT_ROW_FIELDS,
  experimental: { intervalJournal: { on: false } },
  projectsView: 'list',
  journalView: 'calendar',
  trackers: DEFAULT_TRACKERS,
  checkinRemind: '09:00',
  calendarTracker: 'energy',
};

/** statuses that always show as groups / columns */
export const CORE_STATUSES = ['Not started', 'In progress', 'Done'];
