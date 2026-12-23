import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, or } from "drizzle-orm";
import * as schema from "./schema";

const storyOut = z.object({
  id: z.number(),
  title: z.string(),
  body: z.string(),
  summary: z.string(),
  mood: z.string(),
  theme: z.string(),
  kind: z.enum(["story", "podcast"]),
  audience: z.string(),
  lines: z.array(z.object({ speaker: z.string(), text: z.string() })).nullable(),
  seriesId: z.number().nullable(),
  chapter: z.number(),
  favorite: z.boolean(),
  playCount: z.number(),
  createdAt: z.string(),
});

type StoryRow = typeof schema.stories.$inferSelect;

function toOut(row: StoryRow): z.infer<typeof storyOut> {
  let lines: { speaker: string; text: string }[] | null = null;
  if (row.lines) {
    try {
      const parsed = JSON.parse(row.lines) as unknown;
      if (Array.isArray(parsed)) {
        lines = parsed.filter(
          (l): l is { speaker: string; text: string } =>
            typeof l === "object" && l !== null &&
            typeof (l as { speaker?: unknown }).speaker === "string" &&
            typeof (l as { text?: unknown }).text === "string",
        );
      }
    } catch {
      lines = null;
    }
  }
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    summary: row.summary,
    mood: row.mood,
    theme: row.theme,
    kind: row.kind,
    audience: row.audience,
    lines,
    seriesId: row.seriesId,
    chapter: row.chapter,
    favorite: row.favorite === 1,
    playCount: row.playCount,
    createdAt: row.createdAt.toISOString(),
  };
}

const RANDOM_SEEDS = [
  "月亮邮局的夜班邮差", "会做梦的老灯塔", "山顶小屋的冬夜茶会", "星星落进湖里的晚上",
  "云朵面包房的打烊时光", "老火车站的最后一班夜车", "森林图书馆的守夜人", "海边小镇的潮汐信件",
  "屋顶花园的夜来香", "时光修表匠的午夜工坊", "小熊的冬眠前夜", "银河边的摆渡人",
  "雨夜便利店的热牛奶", "雪原上的温泉旅馆", "老槐树下的夏夜凉席", "深海邮轮的甲板故事会",
  "沙漠绿洲的驼铃夜话", "古镇茶馆的说书先生", "天文台值班员的夜空日记", "小岛灯塔与归航的渔船",
  "阁楼里会唱歌的旧钢琴", "月光下的稻田守望者", "极地小站的极光之夜", "巷口修伞老人的雨夜",
];

const LENGTH_GUIDE = {
  short: "约500到700字，朗读约3分钟",
  medium: "约900到1200字，朗读约6分钟",
  long: "约1500到2000字，朗读约10分钟",
} as const;

const genSchema = z.object({
  title: z.string().describe("故事标题，10字以内，有画面感"),
  summary: z.string().describe("一句话简介，30字以内"),
  body: z.string().describe("故事正文，分段用空行分隔，适合朗读，节奏舒缓"),
  mood: z.string().describe("氛围标签，如：温柔安静、治愈温暖、奇幻梦境"),
});

async function insertStory(
  ctx: Ctx,
  values: typeof schema.stories.$inferInsert,
): Promise<z.infer<typeof storyOut>> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.insert(schema.stories).values(values).returning();
  if (!row) throw new Error("保存故事失败，请重试");
  ctx.invalidateQueries();
  return toOut(row);
}

export const Actions = {
  listStories: defineAction({
    description: "列出故事库里的全部故事与播客，最新在前。",
    request: z.object({}),
    response: z.object({ stories: z.array(storyOut) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.stories)
        .orderBy(desc(schema.stories.id))
        .limit(200);
      return { stories: rows.map(toOut) };
    },
  }),

  generateStory: defineAction({
    description: "按主题、心情、听众与篇幅生成一篇新的睡前故事并存入故事库；随机模式自动抽取题材。",
    request: z.object({
      random: z.boolean().default(false),
      theme: z.string().trim().max(60).default(""),
      mood: z.string().trim().max(20).default("温柔安静"),
      audience: z.enum(["大人", "孩子", "亲子共听"]).default("大人"),
      length: z.enum(["short", "medium", "long"]).default("medium"),
      wish: z.string().trim().max(200).default(""),
    }),
    response: z.object({ story: storyOut }),
    async handler(ctx, args) {
      const seed = args.random
        ? (RANDOM_SEEDS[Math.floor(Math.random() * RANDOM_SEEDS.length)] ?? "月亮邮局的夜班邮差")
        : args.theme || "一个安静的夜晚";
      const audienceGuide =
        args.audience === "孩子"
          ? "听众是小朋友：语言简单温暖，多用拟声和重复句式，不出现任何吓人内容，结尾安心入睡。"
          : args.audience === "亲子共听"
            ? "听众是家长和孩子一起：既有童趣也有给大人的温柔，结尾适合道晚安。"
            : "听众是成年人：治愈、松弛，带一点生活哲思，但不要说教，不要励志口号。";
      const prompt = [
        `请创作一篇睡前故事，题材：${seed}。`,
        `期望氛围：${args.mood}。${audienceGuide}`,
        `篇幅：${LENGTH_GUIDE[args.length]}。`,
        args.wish ? `听众的心愿：${args.wish}（自然地融进故事，不要生硬点题）。` : "",
        "要求：开场像深夜电台主持人轻轻开口，一两句把听众带进夜里；情节完整有起承转合但冲突要轻；多写声音、气味、温度等感官细节；句子长短交错适合朗读；结尾渐渐安静下来，像把灯调暗，最后一句适合道晚安。不要出现暴力、恐怖、悬疑惊吓内容。",
      ].filter(Boolean).join("\n");
      const out = await ctx.inference.complete(prompt, {
        schema: genSchema,
        system: "你是深夜电台的睡前故事作者，声音温柔，文字舒缓治愈，专为入睡前朗读而写。",
        timeout_secs: 180,
      });
      const story = await insertStory(ctx, {
        title: out.title,
        body: out.body,
        summary: out.summary,
        mood: out.mood || args.mood,
        theme: seed,
        kind: "story",
        audience: args.audience,
        chapter: 1,
      });
      return { story };
    },
  }),

  continueStory: defineAction({
    description: "为已有故事续写下一章，承接前文人物与情节，存入同一系列。",
    request: z.object({
      storyId: z.number().int().positive(),
      direction: z.string().trim().max(200).default(""),
      length: z.enum(["short", "medium", "long"]).default("medium"),
    }),
    response: z.object({ story: storyOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [base] = await db.select().from(schema.stories).where(eq(schema.stories.id, args.storyId));
      if (!base) throw new Error("找不到这篇故事");
      const seriesId = base.seriesId ?? base.id;
      const chapters = await db
        .select()
        .from(schema.stories)
        .where(or(eq(schema.stories.id, seriesId), eq(schema.stories.seriesId, seriesId)))
        .orderBy(asc(schema.stories.chapter));
      const last = chapters[chapters.length - 1] ?? base;
      const nextChapter = last.chapter + 1;
      const recap = chapters
        .map((c) => `第${c.chapter}章《${c.title}》：${c.summary}`)
        .join("\n");
      const prompt = [
        `这是连载睡前故事《${chapters[0]?.title ?? base.title}》的前情：`,
        recap,
        `上一章结尾部分：${last.body.slice(-600)}`,
        `请续写第${nextChapter}章。保持相同的人物、地点与语气，自然承接上一章结尾，推进一点新的小情节，结尾留一个温柔的小钩子让人想听下一章，但整体依然安静治愈、适合入睡前朗读。`,
        args.direction ? `听众希望这一章：${args.direction}` : "",
        `篇幅：${LENGTH_GUIDE[args.length]}。开场先用一两句轻轻回顾上回，不要重复大段前文。`,
      ].filter(Boolean).join("\n");
      const out = await ctx.inference.complete(prompt, {
        schema: genSchema,
        system: "你是深夜电台的睡前故事作者，正在连载一个温柔的故事，文字舒缓治愈。",
        timeout_secs: 180,
      });
      const story = await insertStory(ctx, {
        title: out.title,
        body: out.body,
        summary: out.summary,
        mood: out.mood || base.mood,
        theme: base.theme,
        kind: "story",
        audience: base.audience,
        seriesId,
        chapter: nextChapter,
      });
      return { story };
    },
  }),

  generatePodcast: defineAction({
    description: "随机或按话题生成一期双人夜话播客脚本并存入故事库。",
    request: z.object({
      topic: z.string().trim().max(60).default(""),
    }),
    response: z.object({ story: storyOut }),
    async handler(ctx, args) {
      const topics = [
        "小时候的夏夜", "那些陪我们长大的老物件", "一个人吃饭的仪式感", "城市里安静的角落",
        "旅行中偶遇的陌生人", "下雨天最适合做的事", "慢慢变好的小习惯", "记忆里的味道",
        "深夜食堂式的温暖小店", "星空与人类的渺小", "老朋友与旧时光", "给忙碌生活留白",
        "四季里最喜欢的时刻", "养植物的治愈感", "一首歌背后的故事", "梦境里去过的地方",
      ];
      const topic = args.topic || (topics[Math.floor(Math.random() * topics.length)] ?? "小时候的夏夜");
      const out = await ctx.inference.complete(
        [
          `请写一期深夜电台双人播客的逐字稿，话题：${topic}。`,
          "两位主持人：阿月（温柔细腻，爱讲小故事）和小星（轻松幽默，接话自然）。",
          "共16到22轮对话，每轮1到3句，口语化、有笑点也有共鸣，像朋友夜聊；开场报幕点题，结尾互相道晚安并预告下期。不要念稿感，不要列提纲，不要出现舞台指示。",
        ].join("\n"),
        {
          schema: z.object({
            title: z.string().describe("本期标题，14字以内"),
            summary: z.string().describe("一句话简介，30字以内"),
            lines: z.array(z.object({
              speaker: z.enum(["阿月", "小星"]),
              text: z.string(),
            })).min(10).max(30),
          }),
          system: "你是深夜播客编剧，写自然温暖的双人夜聊对话。",
          timeout_secs: 180,
        },
      );
      const body = out.lines.map((l) => `${l.speaker}：${l.text}`).join("\n\n");
      const story = await insertStory(ctx, {
        title: out.title,
        body,
        summary: out.summary,
        mood: "夜话闲聊",
        theme: topic,
        kind: "podcast",
        audience: "大人",
        lines: JSON.stringify(out.lines),
        chapter: 1,
      });
      return { story };
    },
  }),

  toggleFavorite: defineAction({
    description: "收藏或取消收藏一篇故事。",
    request: z.object({ storyId: z.number().int().positive() }),
    response: z.object({ favorite: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.stories).where(eq(schema.stories.id, args.storyId));
      if (!row) throw new Error("找不到这篇故事");
      const next = row.favorite === 1 ? 0 : 1;
      await db.update(schema.stories).set({ favorite: next }).where(eq(schema.stories.id, args.storyId));
      ctx.invalidateQueries();
      return { favorite: next === 1 };
    },
  }),

  deleteStory: defineAction({
    description: "从故事库删除一篇故事或播客。",
    request: z.object({ storyId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.stories).where(eq(schema.stories.id, args.storyId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markPlayed: defineAction({
    description: "记录一次播放，更新播放次数与最近播放时间。",
    request: z.object({ storyId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.stories).where(eq(schema.stories.id, args.storyId));
      if (!row) return { ok: false };
      await db
        .update(schema.stories)
        .set({ playCount: row.playCount + 1, lastPlayedAt: new Date() })
        .where(eq(schema.stories.id, args.storyId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
