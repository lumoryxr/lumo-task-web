/**
 * Fast path for simple, read-only chat questions.
 *
 * The chat panel's quick chips send exactly these ("list tasks", "today's
 * tasks", "What's my priority?", "today's stats" / 我的任务, 今天的任务,
 * 今日优先级, 今日进度), so they must always match.
 *
 * "list tasks", "today's tasks", "today's stats" and "what's my priority?" are
 * data lookups. Sending them to the LLM costs two or three sequential model
 * rounds (decide to call a tool → run it → summarise), which on a slow model
 * took 10–26 s in production and tripped the client's timeout. These helpers
 * recognise those questions so the chat route can answer them straight from
 * the user's tasks in well under a second, with or without an AI key.
 *
 * Pure module: no I/O, no imports — unit-tested in isolation.
 */

export type ReadIntent = "list_all" | "list_today" | "stats" | "priority";

/**
 * Lower-case, unify quotes, collapse whitespace, and drop greetings, "please"
 * and trailing punctuation / sentence particles, so "What's my priority?" and
 * "what’s my priority" compare equal.
 */
export function normalizeChatText(text: string): string {
  let t = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  // Leading greeting / politeness.
  t = t.replace(/^(?:hey|hi|hello|ok|okay|please|pls)[,，\s]+/, "");
  t = t.replace(/^(?:请|帮我|麻烦|请帮我)\s*/, "");
  // Trailing punctuation, emoji-free sentence particles and "please".
  for (let i = 0; i < 3; i++) {
    t = t
      .replace(/[\s?？!！.。~～,，、…]+$/u, "")
      .replace(/\s+(?:please|pls)$/, "")
      .replace(/(?:吗|呢|呀|啊|吧)$/u, "")
      .trim();
  }
  return t;
}

const LIST_TODAY: RegExp[] = [
  /^(?:(?:show|list|view|see|get)\s+(?:me\s+)?)?(?:my\s+)?(?:today'?s?|todays)\s+(?:tasks?|plan|to-?dos?|list)$/,
  /^(?:(?:show|list|view|see|get)\s+(?:me\s+)?)?(?:my\s+)?(?:tasks?|to-?dos?|plan)\s+(?:for\s+)?today$/,
  /^what(?:'s|\s+is|\s+are)?\s+(?:on\s+)?(?:my\s+)?(?:tasks?|plan|agenda|list|to-?dos?)\s+(?:for\s+)?today$/,
  /^what(?:'s|\s+is)?\s+on\s+(?:my\s+)?(?:plate|list|agenda)\s+today$/,
  /^(?:我)?(?:今天|今日)的?(?:任务|待办|计划)(?:列表|清单)?(?:有哪些|有什么|是什么)?$/u,
  /^(?:我)?(?:今天|今日)(?:有|要做)(?:什么|哪些)(?:任务|待办|事情?)$/u,
  /^(?:我)?(?:今天|今日)(?:要做|该做|做)(?:什么|啥)$/u,
  /^(?:查看|显示|列出|看看)(?:一下)?(?:今天|今日)的?(?:任务|待办|计划)$/u,
];

const LIST_ALL: RegExp[] = [
  /^(?:(?:show|list|view|see|get)\s+(?:me\s+)?)?(?:all\s+)?(?:of\s+)?(?:my\s+)?(?:tasks?|to-?dos?)$/,
  /^what(?:'s|\s+is|\s+are)\s+(?:all\s+)?my\s+(?:tasks?|to-?dos?)$/,
  /^what\s+tasks?\s+do\s+i\s+have$/,
  /^(?:查看|显示|列出|看看)?(?:一下)?(?:我的|所有|全部|所有的|全部的)?任务(?:列表|清单)?$/u,
  /^(?:我)?有(?:哪些|什么)任务$/u,
];

const STATS: RegExp[] = [
  /^(?:show\s+(?:me\s+)?)?(?:my\s+)?(?:today'?s?\s+|todays\s+)?(?:stats|statistics|progress)(?:\s+(?:for\s+)?today)?$/,
  /^how\s+am\s+i\s+doing(?:\s+today)?$/,
  /^what\s+(?:did\s+i|have\s+i)\s+(?:get\s+done|done|complete|completed|finish|finished)(?:\s+today)?$/,
  /^(?:我的?)?(?:今天|今日)的?(?:统计|进度|完成情况)$/u,
  /^(?:我的?)?(?:统计|进度|完成情况)$/u,
  /^(?:我)?(?:今天|今日)完成了(?:什么|哪些|多少)(?:任务)?$/u,
];

const PRIORITY: RegExp[] = [
  /^what(?:'s|\s+is)\s+(?:my\s+)?(?:top\s+|main\s+|current\s+|biggest\s+|#1\s+|first\s+)?priority(?:\s+(?:today|now|right\s+now))?$/,
  /^(?:my\s+)?(?:top\s+)?priority(?:\s+(?:today|now))?$/,
  /^what\s+should\s+i\s+(?:do|work\s+on|focus\s+on|start\s+with|tackle)(?:\s+(?:next|now|first|today|right\s+now))?$/,
  /^what(?:'s|\s+is)\s+(?:my\s+)?(?:next|most\s+important)\s+task$/,
  /^(?:my\s+)?next\s+task$/,
  /^(?:我的?)?(?:今天|今日|现在)?的?(?:优先级|最高优先级|最优先)(?:最高)?的?(?:任务|事)?(?:是什么|是哪个)?$/u,
  /^(?:我)?(?:现在|接下来|下一步|今天)?(?:应该|该)?先?做(?:什么|啥|哪个)$/u,
  /^(?:我)?(?:现在|接下来|下一步)(?:应该|该)?(?:做)?(?:什么|啥|哪个)$/u,
  /^(?:我)?(?:最重要|最紧急)的?(?:任务|事)(?:是什么|是哪个)?$/u,
];

/**
 * Which read-only question this message is, or null when it is anything else
 * (those still go to the LLM). Anchored patterns only: a longer sentence that
 * merely contains "tasks" must not be short-circuited.
 */
export function matchReadIntent(text: string): ReadIntent | null {
  const t = normalizeChatText(text);
  if (!t || t.length > 60) return null;
  // Order matters: "today's tasks" must not fall into the generic list.
  if (LIST_TODAY.some((re) => re.test(t))) return "list_today";
  if (PRIORITY.some((re) => re.test(t))) return "priority";
  if (STATS.some((re) => re.test(t))) return "stats";
  if (LIST_ALL.some((re) => re.test(t))) return "list_all";
  return null;
}

export interface PriorityCandidate {
  quadrant?: string | null;
  today?: boolean | null;
  due?: string | null;
  completed?: boolean | null;
}

function rank(t: PriorityCandidate, today: string): number {
  const overdueOrDue = !!t.due && t.due.slice(0, 10) <= today;
  if (t.quadrant === "Q1" && t.today) return 0;
  if (t.quadrant === "Q1") return 1;
  if (overdueOrDue) return 2;
  if (t.today) return 3;
  if (t.quadrant === "Q2") return 4;
  return 5;
}

/**
 * Deterministic "what should I do first" pick, matching the app's matrix:
 * Q1 in today's plan → any Q1 → due/overdue → today's plan → Q2 → the rest;
 * earliest due date breaks ties, then the original order.
 */
export function pickPriorityTask<T extends PriorityCandidate>(tasks: T[], today: string): T | null {
  const open = tasks.filter((t) => !t.completed);
  if (open.length === 0) return null;
  const indexed = open.map((t, i) => ({ t, i, r: rank(t, today), d: t.due ? t.due.slice(0, 10) : "9999-99-99" }));
  indexed.sort((a, b) => a.r - b.r || a.d.localeCompare(b.d) || a.i - b.i);
  return indexed[0].t;
}
