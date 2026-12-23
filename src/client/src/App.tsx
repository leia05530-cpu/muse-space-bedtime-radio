import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  BookOpen, ChevronLeft, CloudRain, Dices, FastForward, Heart, Library, Moon,
  Pause, Play, Podcast, Radio, Rewind, Shuffle, Sparkles, Square, Timer,
  Trash2, Volume2, Waves, Wind, X,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import nightRadio from "./assets/night-radio.webp";

const FIELDS = actionFields<typeof Actions>();
type Story = ApiResponse<typeof api, "listStories">["stories"][number];
type Segment = { text: string; speaker?: string; para: number };
type Tab = "radio" | "custom" | "library";
type Ambient = "off" | "rain" | "ocean" | "wind";

const MOODS = ["温柔安静", "治愈温暖", "奇幻梦境", "怀旧时光", "轻松幽默", "深海静谧"];
const THEME_PRESETS = ["月亮邮局", "森林小屋", "海边灯塔", "云朵面包房", "老火车站", "星空天文台", "雨夜小镇", "雪山温泉"];
const PODCAST_TOPICS = ["小时候的夏夜", "城市里安静的角落", "下雨天最适合做的事", "记忆里的味道", "老朋友与旧时光", "梦境里去过的地方"];

function segmentsFor(story: Story): Segment[] {
  if (story.kind === "podcast" && story.lines && story.lines.length > 0) {
    return story.lines.map((l, i) => ({ text: l.text, speaker: l.speaker, para: i }));
  }
  const paras = story.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const segs: Segment[] = [];
  paras.forEach((para, pi) => {
    const parts = para.match(/[^。！？…]+[。！？…]+[」』”’]?|[^。！？…]+$/g) ?? [para];
    for (const part of parts) {
      const text = part.trim();
      if (text) segs.push({ text, para: pi });
    }
  });
  return segs.length ? segs : [{ text: story.body, para: 0 }];
}

function estimateMinutes(story: Story): number {
  return Math.max(1, Math.round(story.body.length / 220));
}

function greeting(): string {
  const h = new Date().getHours();
  if (h >= 22 || h < 5) return "夜深了，把灯调暗一点";
  if (h >= 18) return "晚上好，今晚听点什么";
  if (h >= 12) return "午后小憩，也适合听故事";
  return "早上好，先收藏今晚的故事";
}

export function App() {
  const queryClient = useQueryClient();
  const storiesQuery = useQuery({ queryKey: ["stories"], queryFn: () => api.listStories({}) });
  const stories = useMemo(() => storiesQuery.data?.stories ?? [], [storiesQuery.data]);

  const [tab, setTab] = useState<Tab>("radio");
  const [notice, setNotice] = useState("");
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [readerId, setReaderId] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [segIndex, setSegIndex] = useState(0);
  const [rate, setRate] = useState(0.92);
  const [voiceURI, setVoiceURI] = useState("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [continuous, setContinuous] = useState(false);
  const [sleepMin, setSleepMin] = useState(0);
  const [sleepLeft, setSleepLeft] = useState(0);
  const [ambient, setAmbient] = useState<Ambient>("off");
  const [ambientVol, setAmbientVol] = useState(0.5);
  const [showPlayerSettings, setShowPlayerSettings] = useState(false);

  const tokenRef = useRef(0);
  const rateRef = useRef(rate);
  const voiceRef = useRef(voiceURI);
  const continuousRef = useRef(continuous);
  const storiesRef = useRef<Story[]>([]);
  const ambientRef = useRef<{ ctx: AudioContext; gain: GainNode; nodes: AudioNode[] } | null>(null);
  rateRef.current = rate;
  voiceRef.current = voiceURI;
  continuousRef.current = continuous;
  storiesRef.current = stories;

  const current = stories.find((s) => s.id === currentId) ?? null;
  const reader = stories.find((s) => s.id === readerId) ?? null;
  const currentSegments = useMemo(() => (current ? segmentsFor(current) : []), [current]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => {
      const vs = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("zh"));
      setVoices(vs);
    };
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => { window.speechSynthesis.onvoiceschanged = null; };
  }, []);

  useEffect(() => () => {
    tokenRef.current += 1;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    stopAmbient();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["stories"] });

  const markPlayed = useMutation({
    mutationFn: (storyId: number) => api.markPlayed({ storyId }),
    onError: () => {},
    onSettled: invalidate,
  });

  function stopAmbient() {
    const a = ambientRef.current;
    if (a) {
      a.nodes.forEach((n) => { try { n.disconnect(); } catch { /* noop */ } });
      void a.ctx.close().catch(() => undefined);
      ambientRef.current = null;
    }
  }

  function startAmbient(kind: Ambient, vol: number) {
    stopAmbient();
    if (kind === "off") return;
    try {
      const ctx = new AudioContext();
      const len = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i += 1) {
        const white = Math.random() * 2 - 1;
        last = kind === "rain" ? white : (last + 0.02 * white) / 1.02;
        data[i] = kind === "rain" ? white * 0.5 : last * 3.2;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = kind === "rain" ? 900 : kind === "ocean" ? 520 : 380;
      const gain = ctx.createGain();
      gain.gain.value = (kind === "rain" ? 0.05 : 0.11) * vol;
      const nodes: AudioNode[] = [source, filter, gain];
      if (kind !== "rain") {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = kind === "ocean" ? 0.09 : 0.05;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = gain.gain.value * 0.65;
        lfo.connect(lfoGain);
        lfoGain.connect(gain.gain);
        lfo.start();
        nodes.push(lfo, lfoGain);
      }
      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();
      ambientRef.current = { ctx, gain, nodes };
    } catch {
      setNotice("这个浏览器暂时放不了环境音，故事朗读不受影响。");
    }
  }

  function changeAmbient(kind: Ambient) {
    setAmbient(kind);
    startAmbient(kind, ambientVol);
  }

  function speakFrom(story: Story, startIndex: number) {
    if (!("speechSynthesis" in window)) {
      setNotice("这个浏览器不支持朗读，可以打开故事静静阅读。");
      setReaderId(story.id);
      return;
    }
    const segs = segmentsFor(story);
    const token = ++tokenRef.current;
    window.speechSynthesis.cancel();
    setCurrentId(story.id);
    setPlaying(true);

    let errorStreak = 0;
    const speakAt = (index: number) => {
      if (token !== tokenRef.current) return;
      const seg = segs[index];
      if (!seg) {
        setPlaying(false);
        setSegIndex(0);
        if (continuousRef.current) {
          const others = storiesRef.current.filter((s) => s.id !== story.id);
          const next = others[Math.floor(Math.random() * others.length)];
          if (next) {
            setNotice(`连播下一台：《${next.title}》`);
            playStory(next);
          } else {
            setNotice("电台里只有这一篇，正在为你生成下一篇…");
            generate.mutate({ random: true, theme: "", mood: "温柔安静", audience: "大人", length: "medium", wish: "" });
          }
        } else {
          setNotice("故事讲完了，晚安。");
        }
        return;
      }
      setSegIndex(index);
      const utter = new SpeechSynthesisUtterance(seg.text);
      utter.lang = "zh-CN";
      utter.rate = rateRef.current;
      utter.pitch = seg.speaker === "阿月" ? 1.12 : seg.speaker === "小星" ? 0.88 : 1;
      const voice = window.speechSynthesis.getVoices().find((v) => v.voiceURI === voiceRef.current);
      if (voice) utter.voice = voice;
      utter.onend = () => { errorStreak = 0; if (token === tokenRef.current) speakAt(index + 1); };
      utter.onerror = (e) => {
        if (token !== tokenRef.current) return;
        if (e.error === "interrupted" || e.error === "canceled") return;
        errorStreak += 1;
        if (errorStreak >= 2) {
          setPlaying(false);
          setNotice("这个设备的朗读声音暂时用不了，可以先静静阅读，或换个浏览器再听。");
          return;
        }
        speakAt(index + 1);
      };
      window.speechSynthesis.speak(utter);
    };
    speakAt(startIndex);
  }

  function playStory(story: Story, fromIndex = 0) {
    setNotice("");
    markPlayed.mutate(story.id);
    speakFrom(story, fromIndex);
  }

  function pausePlayback() {
    tokenRef.current += 1;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setPlaying(false);
  }

  function stopPlayback() {
    pausePlayback();
    setSegIndex(0);
  }

  function skip(delta: number) {
    if (!current) return;
    const next = Math.min(Math.max(segIndex + delta, 0), currentSegments.length - 1);
    speakFrom(current, next);
  }

  // 睡眠定时
  useEffect(() => {
    if (sleepMin <= 0) { setSleepLeft(0); return; }
    setSleepLeft(sleepMin * 60);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const left = sleepMin * 60 - Math.floor((Date.now() - started) / 1000);
      if (left <= 0) {
        window.clearInterval(timer);
        setSleepLeft(0);
        setSleepMin(0);
        tokenRef.current += 1;
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        setPlaying(false);
        stopAmbient();
        setAmbient("off");
        setNotice("睡眠定时到了，电台已经轻轻关上。晚安。");
      } else {
        setSleepLeft(left);
      }
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sleepMin]);

  const generate = useMutation({
    mutationFn: (args: { random: boolean; theme: string; mood: string; audience: "大人" | "孩子" | "亲子共听"; length: "short" | "medium" | "long"; wish: string }) =>
      api.generateStory(args),
    onSuccess: ({ story }) => {
      invalidate();
      setReaderId(story.id);
      setNotice(`新故事《${story.title}》已开播`);
      playStory(story);
    },
    onError: () => setNotice("故事生成没成功，电台信号有点弱，再试一次。"),
  });

  const podcast = useMutation({
    mutationFn: (topic: string) => api.generatePodcast({ topic }),
    onSuccess: ({ story }) => {
      invalidate();
      setReaderId(story.id);
      setNotice(`今晚的夜话《${story.title}》开播了`);
      playStory(story);
    },
    onError: () => setNotice("播客生成没成功，再试一次。"),
  });

  const continueMut = useMutation({
    mutationFn: (args: { storyId: number; direction: string }) =>
      api.continueStory({ storyId: args.storyId, direction: args.direction, length: "medium" }),
    onSuccess: ({ story }) => {
      invalidate();
      setReaderId(story.id);
      setNotice(`第 ${story.chapter} 章《${story.title}》续上了`);
      playStory(story);
    },
    onError: () => setNotice("续写没成功，再试一次。"),
  });

  const favoriteMut = useMutation({
    mutationFn: (storyId: number) => api.toggleFavorite({ storyId }),
    onError: () => setNotice("收藏操作没成功。"),
    onSettled: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: (storyId: number) => api.deleteStory({ storyId }),
    onSuccess: (_data, storyId) => {
      if (currentId === storyId) { stopPlayback(); setCurrentId(null); }
      if (readerId === storyId) setReaderId(null);
      setNotice("已从故事库移除。");
    },
    onError: () => setNotice("删除没成功。"),
    onSettled: invalidate,
  });

  const busy = generate.isPending || podcast.isPending || continueMut.isPending;
  const favorites = stories.filter((s) => s.favorite);
  const totalPlays = stories.reduce((sum, s) => sum + s.playCount, 0);

  function randomPlay() {
    if (stories.length === 0) {
      generate.mutate({ random: true, theme: "", mood: "温柔安静", audience: "大人", length: "medium", wish: "" });
      return;
    }
    const pool = stories.filter((s) => s.id !== currentId);
    const pick = (pool.length ? pool : stories)[Math.floor(Math.random() * (pool.length ? pool.length : stories.length))];
    if (pick) {
      setReaderId(pick.id);
      playStory(pick);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className={`mx-auto w-full max-w-3xl px-4 ${current ? "pb-44" : "pb-28"}`}>
        {reader ? (
          <Reader
            story={reader}
            isCurrent={current?.id === reader.id}
            playing={playing && current?.id === reader.id}
            segIndex={current?.id === reader.id ? segIndex : -1}
            segments={segmentsFor(reader)}
            busy={busy}
            onBack={() => setReaderId(null)}
            onPlay={() => (current?.id === reader.id && segIndex > 0 ? speakFrom(reader, segIndex) : playStory(reader))}
            onPause={pausePlayback}
            onSeekSentence={(i) => speakFrom(reader, i)}
            onFavorite={() => favoriteMut.mutate(reader.id)}
            onContinue={(direction) => continueMut.mutate({ storyId: reader.id, direction })}
            onDelete={() => deleteMut.mutate(reader.id)}
          />
        ) : (
          <>
            {tab === "radio" && (
              <section className="fade-in">
                <div className="relative -mx-4 overflow-hidden">
                  <img
                    src={nightRadio}
                    alt="小兔子坐在弯月上抱着收音机，月光下的小镇与湖泊"
                    className="h-[340px] w-full object-cover object-[50%_18%] sm:h-[420px]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[var(--bg)] via-transparent to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 px-5 pb-2">
                    <p className="inline-block rounded-full bg-black/30 px-3 py-1 text-sm text-[var(--moon)]">{greeting()}</p>
                    <h1 className="font-story mt-1 text-3xl font-semibold text-white drop-shadow-lg">今晚，听个故事再睡</h1>
                  </div>
                </div>

                <Dial storyId={current?.id ?? stories[0]?.id ?? 7} playing={playing} />

                <div className="mt-4 grid grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={randomPlay}
                    disabled={busy}
                    className="flex flex-col items-center gap-2 rounded-3xl bg-[var(--accent)] px-2 py-4 font-medium text-[var(--on-accent)] shadow-lg disabled:opacity-60"
                  >
                    <Shuffle className="h-6 w-6" aria-hidden />
                    随机开播
                  </button>
                  <button
                    type="button"
                    onClick={() => generate.mutate({ random: true, theme: "", mood: "温柔安静", audience: "大人", length: "medium", wish: "" })}
                    disabled={busy}
                    className="flex flex-col items-center gap-2 rounded-3xl bg-[var(--surface)] px-2 py-4 font-medium shadow disabled:opacity-60"
                  >
                    <Sparkles className="h-6 w-6 text-[var(--accent)]" aria-hidden />
                    生成新故事
                  </button>
                  <button
                    type="button"
                    onClick={() => podcast.mutate("")}
                    disabled={busy}
                    className="flex flex-col items-center gap-2 rounded-3xl bg-[var(--surface)] px-2 py-4 font-medium shadow disabled:opacity-60"
                  >
                    <Podcast className="h-6 w-6 text-[var(--accent)]" aria-hidden />
                    双人夜话
                  </button>
                </div>

                {busy && <GeneratingNote />}

                <h2 className="font-story mt-8 text-xl font-semibold">按今晚的心情选一台</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {MOODS.map((mood) => (
                    <button
                      key={mood}
                      type="button"
                      disabled={busy}
                      onClick={() => generate.mutate({ random: true, theme: "", mood, audience: "大人", length: "medium", wish: "" })}
                      className="rounded-full bg-[var(--surface)] px-4 py-2 text-sm shadow-sm disabled:opacity-60"
                    >
                      {mood}
                    </button>
                  ))}
                </div>

                <h2 className="font-story mt-8 text-xl font-semibold">夜话播客话题</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {PODCAST_TOPICS.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      disabled={busy}
                      onClick={() => podcast.mutate(topic)}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm disabled:opacity-60"
                    >
                      {topic}
                    </button>
                  ))}
                </div>

                {stories.length > 0 && (
                  <>
                    <div className="mt-8 flex items-baseline justify-between">
                      <h2 className="font-story text-xl font-semibold">最近播出</h2>
                      <span className="text-sm text-[var(--dim)]">共 {stories.length} 篇 · 收藏 {favorites.length} · 播放 {totalPlays} 次</span>
                    </div>
                    <div className="mt-3 space-y-3">
                      {stories.slice(0, 4).map((story) => (
                        <StoryCard
                          key={story.id}
                          story={story}
                          isCurrent={current?.id === story.id}
                          playing={playing && current?.id === story.id}
                          onOpen={() => setReaderId(story.id)}
                          onPlay={() => playStory(story)}
                          onPause={pausePlayback}
                          onFavorite={() => favoriteMut.mutate(story.id)}
                        />
                      ))}
                    </div>
                  </>
                )}
                {stories.length === 0 && !storiesQuery.isPending && (
                  <p className="mt-8 rounded-3xl bg-[var(--surface)] p-5 text-center text-[var(--dim)]">
                    电台刚刚开播，故事库还是空的。点「随机开播」，第一篇故事马上就来。
                  </p>
                )}
              </section>
            )}

            {tab === "custom" && (
              <CustomForm
                busy={busy}
                onGenerate={(args) => generate.mutate(args)}
              />
            )}

            {tab === "library" && (
              <LibraryView
                stories={stories}
                loading={storiesQuery.isPending}
                currentId={current?.id ?? null}
                playing={playing}
                onOpen={(s) => setReaderId(s.id)}
                onPlay={playStory}
                onPause={pausePlayback}
                onFavorite={(id) => favoriteMut.mutate(id)}
                onGoRadio={() => setTab("radio")}
              />
            )}
          </>
        )}

        {notice && (
          <p role="status" className="fade-in mt-5 rounded-2xl bg-[var(--surface)] px-4 py-3 text-center text-sm text-[var(--dim)]">
            {notice}
          </p>
        )}
      </main>

      {/* 底部导航 */}
      <nav aria-label="电台导航" className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur">
        {current && (
          <div className="mx-auto w-full max-w-3xl px-4 pt-2">
            <PlayerBar
              story={current}
              playing={playing}
              segIndex={segIndex}
              total={currentSegments.length}
              sleepLeft={sleepLeft}
              onToggle={() => (playing ? pausePlayback() : speakFrom(current, segIndex))}
              onStop={stopPlayback}
              onSkip={skip}
              onOpen={() => setReaderId(current.id)}
              onToggleSettings={() => setShowPlayerSettings((v) => !v)}
            />
            {showPlayerSettings && (
              <PlayerSettings
                rate={rate}
                onRate={setRate}
                voices={voices}
                voiceURI={voiceURI}
                onVoice={setVoiceURI}
                continuous={continuous}
                onContinuous={setContinuous}
                sleepMin={sleepMin}
                onSleep={setSleepMin}
                ambient={ambient}
                onAmbient={changeAmbient}
                ambientVol={ambientVol}
                onAmbientVol={(v) => {
                  setAmbientVol(v);
                  if (ambientRef.current) {
                    ambientRef.current.gain.gain.value = (ambient === "rain" ? 0.05 : 0.11) * v;
                  }
                }}
              />
            )}
          </div>
        )}
        <div className="mx-auto grid w-full max-w-3xl grid-cols-3">
          {([
            { key: "radio", label: "电台", icon: Radio },
            { key: "custom", label: "定制故事", icon: BookOpen },
            { key: "library", label: "故事库", icon: Library },
          ] as const).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key && !reader}
              onClick={() => { setTab(key); setReaderId(null); }}
              className={`flex flex-col items-center gap-0.5 py-2.5 text-xs ${tab === key && !reader ? "font-semibold text-[var(--accent)]" : "text-[var(--dim)]"}`}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function Dial({ storyId, playing }: { storyId: number; playing: boolean }) {
  const freq = 88 + ((storyId * 37) % 200) / 10;
  const pct = ((freq - 88) / 20) * 100;
  return (
    <div className="mt-3 rounded-3xl bg-[var(--night)] px-5 py-4 text-[var(--moon)] shadow-inner" aria-hidden>
      <div className="flex items-center justify-between text-xs tracking-widest opacity-80">
        <span>FM</span>
        <span className="font-story text-base tracking-normal">月光频率 {freq.toFixed(1)}</span>
        <span className={playing ? "text-[var(--accent)]" : ""}>{playing ? "● ON AIR" : "○ 待机"}</span>
      </div>
      <div className="relative mt-3 h-6">
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/25" />
        {Array.from({ length: 21 }, (_, i) => (
          <span
            key={i}
            className="absolute top-1/2 w-px -translate-y-1/2 bg-white/40"
            style={{ left: `${i * 5}%`, height: i % 5 === 0 ? 14 : 8 }}
          />
        ))}
        <span
          className="absolute top-0 h-6 w-[3px] -translate-x-1/2 rounded bg-[var(--accent)] shadow-[0_0_10px_rgba(232,177,90,0.9)] transition-all duration-700"
          style={{ left: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between text-[10px] opacity-60">
        <span>88</span><span>93</span><span>98</span><span>103</span><span>108</span>
      </div>
    </div>
  );
}

const GEN_PHRASES = ["主持人正在翻故事本…", "月亮把信号调亮了一点…", "小兔子在给收音机上弦…", "星星们排队坐好了…"];
function GeneratingNote() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setI((v) => (v + 1) % GEN_PHRASES.length), 2600);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="fade-in mt-4 flex items-center justify-center gap-3 rounded-3xl bg-[var(--surface)] px-4 py-4" role="status">
      <span className="flex h-5 items-end gap-1" aria-hidden>
        {[0, 1, 2, 3].map((n) => (
          <span key={n} className="eq-bar w-1 rounded bg-[var(--accent)]" style={{ height: 18, animationDelay: `${n * 0.16}s` }} />
        ))}
      </span>
      <span className="text-sm text-[var(--dim)]">{GEN_PHRASES[i]}</span>
    </div>
  );
}

function Cover({ story, size = "md" }: { story: Story; size?: "md" | "lg" }) {
  const hue = (story.id * 47) % 360;
  const dim = size === "lg" ? "h-20 w-20" : "h-14 w-14";
  return (
    <div
      aria-hidden
      className={`relative ${dim} shrink-0 overflow-hidden rounded-2xl`}
      style={{ background: `linear-gradient(150deg, hsl(${hue} 45% 26%), hsl(${(hue + 60) % 360} 50% 14%))` }}
    >
      <Moon className="absolute left-1/2 top-1/2 h-1/2 w-1/2 -translate-x-1/2 -translate-y-1/2 text-[#f5ecd7]" fill="#f5ecd7" />
      <span className="absolute right-2 top-2 h-1 w-1 rounded-full bg-white/90" />
      <span className="absolute bottom-2 left-2.5 h-1 w-1 rounded-full bg-white/70" />
      {story.kind === "podcast" && (
        <Podcast className="absolute bottom-1.5 right-1.5 h-4 w-4 text-[#e8b15a]" />
      )}
    </div>
  );
}

function StoryCard({ story, isCurrent, playing, onOpen, onPlay, onPause, onFavorite }: {
  story: Story;
  isCurrent: boolean;
  playing: boolean;
  onOpen: () => void;
  onPlay: () => void;
  onPause: () => void;
  onFavorite: () => void;
}) {
  return (
    <article className={`flex gap-3 rounded-3xl bg-[var(--surface)] p-3 shadow-sm ${isCurrent ? "ring-2 ring-[var(--accent)]" : ""}`}>
      <button type="button" onClick={onOpen} aria-label={`打开《${story.title}》`} className="shrink-0">
        <Cover story={story} />
      </button>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} className="block w-full text-left">
          <h3 className="font-story truncate text-lg font-semibold">
            {story.chapter > 1 ? `第${story.chapter}章 · ` : ""}{story.title}
          </h3>
          <p className="mt-0.5 line-clamp-2 text-sm text-[var(--dim)]">{story.summary || story.body.slice(0, 60)}</p>
        </button>
        <p className="mt-1 text-xs text-[var(--dim)]">
          {story.kind === "podcast" ? "双人夜话" : story.mood} · 约{estimateMinutes(story)}分钟
          {story.playCount > 0 ? ` · 听过${story.playCount}次` : ""}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-center justify-center gap-1">
        <button
          type="button"
          aria-label={playing ? `暂停《${story.title}》` : `播放《${story.title}》`}
          onClick={playing ? onPause : onPlay}
          className={`flex h-11 w-11 items-center justify-center rounded-full ${playing ? "moon-playing bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}
        >
          {playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
        </button>
        <button
          type="button"
          aria-label={story.favorite ? `取消收藏《${story.title}》` : `收藏《${story.title}》`}
          aria-pressed={story.favorite}
          onClick={onFavorite}
          className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)]"
        >
          <Heart className="h-5 w-5" fill={story.favorite ? "#d96a8a" : "none"} color={story.favorite ? "#d96a8a" : "currentColor"} aria-hidden />
        </button>
      </div>
    </article>
  );
}

function CustomForm({ busy, onGenerate }: {
  busy: boolean;
  onGenerate: (args: { random: boolean; theme: string; mood: string; audience: "大人" | "孩子" | "亲子共听"; length: "short" | "medium" | "long"; wish: string }) => void;
}) {
  const [theme, setTheme] = useState("");
  const [mood, setMood] = useState("温柔安静");
  const [audience, setAudience] = useState<"大人" | "孩子" | "亲子共听">("大人");
  const [length, setLength] = useState<"short" | "medium" | "long">("medium");
  const [wish, setWish] = useState("");
  const [error, setError] = useState("");

  return (
    <section className="fade-in pt-6">
      <h1 className="font-story text-2xl font-semibold">为今晚定制一篇</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">告诉电台你想听什么，剩下的交给月亮。</p>

      <label htmlFor="theme" className="mt-6 block font-medium">故事题材</label>
      <input
        id="theme"
        {...FIELDS.generateStory.theme}
        value={theme}
        onChange={(e) => { setTheme(e.target.value); setError(""); }}
        placeholder="比如：一只守灯塔的老猫"
        className="mt-2 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
      />
      <div className="mt-2 flex flex-wrap gap-2">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => { setTheme(preset); setError(""); }}
            className={`rounded-full px-3 py-1.5 text-sm ${theme === preset ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
          >
            {preset}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setTheme(THEME_PRESETS[Math.floor(Math.random() * THEME_PRESETS.length)] ?? "")}
          className="flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm"
        >
          <Dices className="h-4 w-4" aria-hidden /> 帮我选
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}

      <h2 className="mt-6 font-medium">今晚的心情</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {MOODS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mood === m}
            onClick={() => setMood(m)}
            className={`rounded-full px-4 py-2 text-sm ${mood === m ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
          >
            {m}
          </button>
        ))}
      </div>

      <h2 className="mt-6 font-medium">听给谁</h2>
      <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="听众">
        {(["大人", "孩子", "亲子共听"] as const).map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={audience === a}
            onClick={() => setAudience(a)}
            className={`rounded-2xl py-3 ${audience === a ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
          >
            {a}
          </button>
        ))}
      </div>

      <h2 className="mt-6 font-medium">篇幅</h2>
      <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="篇幅">
        {([
          { key: "short", label: "短篇 · 约3分钟" },
          { key: "medium", label: "中篇 · 约6分钟" },
          { key: "long", label: "长篇 · 约10分钟" },
        ] as const).map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={length === key}
            onClick={() => setLength(key)}
            className={`rounded-2xl px-1 py-3 text-sm ${length === key ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <label htmlFor="wish" className="mt-6 block font-medium">小小的心愿（可选）</label>
      <input
        id="wish"
        {...FIELDS.generateStory.wish}
        value={wish}
        onChange={(e) => setWish(e.target.value)}
        placeholder="比如：希望主角和奶奶和好，或者出现一只柴犬"
        className="mt-2 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
      />

      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (!theme.trim()) { setError("先写一个题材，或者点上面的灵感选一个。"); return; }
          onGenerate({ random: false, theme: theme.trim(), mood, audience, length, wish: wish.trim() });
        }}
        className="mt-8 flex w-full items-center justify-center gap-2 rounded-3xl bg-[var(--accent)] py-4 text-lg font-medium text-[var(--on-accent)] shadow-lg disabled:opacity-60"
      >
        <Sparkles className="h-5 w-5" aria-hidden />
        {busy ? "正在生成…" : "生成并开播"}
      </button>
      {busy && <GeneratingNote />}
    </section>
  );
}

function LibraryView({ stories, loading, currentId, playing, onOpen, onPlay, onPause, onFavorite, onGoRadio }: {
  stories: Story[];
  loading: boolean;
  currentId: number | null;
  playing: boolean;
  onOpen: (s: Story) => void;
  onPlay: (s: Story) => void;
  onPause: () => void;
  onFavorite: (id: number) => void;
  onGoRadio: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "story" | "podcast" | "favorite" | "series">("all");
  const [query, setQuery] = useState("");
  const filtered = stories.filter((s) => {
    if (filter === "story" && s.kind !== "story") return false;
    if (filter === "podcast" && s.kind !== "podcast") return false;
    if (filter === "favorite" && !s.favorite) return false;
    if (filter === "series" && !(s.seriesId !== null || s.chapter > 1)) return false;
    if (query.trim() && !`${s.title}${s.summary}${s.theme}`.includes(query.trim())) return false;
    return true;
  });

  return (
    <section className="fade-in pt-6">
      <h1 className="font-story text-2xl font-semibold">故事库</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">听过的故事都在这里，随时重听或续写下一章。</p>
      <input
        aria-label="搜索故事"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索标题或题材"
        className="mt-4 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        {([
          { key: "all", label: "全部" },
          { key: "story", label: "故事" },
          { key: "podcast", label: "夜话播客" },
          { key: "favorite", label: "收藏" },
          { key: "series", label: "连载中" },
        ] as const).map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-full px-4 py-2 text-sm ${filter === key ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && <p className="mt-8 text-center text-[var(--dim)]">正在打开故事库…</p>}
      {!loading && filtered.length === 0 && (
        <div className="mt-8 rounded-3xl bg-[var(--surface)] p-6 text-center">
          <Moon className="mx-auto h-8 w-8 text-[var(--accent)]" aria-hidden />
          <p className="mt-2 text-[var(--dim)]">
            {stories.length === 0 ? "故事库还是空的，去电台生成第一篇吧。" : "没有符合的故事，换个筛选试试。"}
          </p>
          {stories.length === 0 && (
            <button type="button" onClick={onGoRadio} className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-medium text-[var(--on-accent)]">
              去电台开播
            </button>
          )}
        </div>
      )}
      <div className="mt-4 space-y-3">
        {filtered.map((story) => (
          <StoryCard
            key={story.id}
            story={story}
            isCurrent={currentId === story.id}
            playing={playing && currentId === story.id}
            onOpen={() => onOpen(story)}
            onPlay={() => onPlay(story)}
            onPause={onPause}
            onFavorite={() => onFavorite(story.id)}
          />
        ))}
      </div>
    </section>
  );
}

function Reader({ story, isCurrent, playing, segIndex, segments, busy, onBack, onPlay, onPause, onSeekSentence, onFavorite, onContinue, onDelete }: {
  story: Story;
  isCurrent: boolean;
  playing: boolean;
  segIndex: number;
  segments: Segment[];
  busy: boolean;
  onBack: () => void;
  onPlay: () => void;
  onPause: () => void;
  onSeekSentence: (i: number) => void;
  onFavorite: () => void;
  onContinue: (direction: string) => void;
  onDelete: () => void;
}) {
  const [direction, setDirection] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const activeRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (playing && activeRef.current) {
      activeRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [segIndex, playing]);

  const paras = useMemo(() => {
    const map = new Map<number, { seg: Segment; index: number }[]>();
    segments.forEach((seg, index) => {
      const arr = map.get(seg.para) ?? [];
      arr.push({ seg, index });
      map.set(seg.para, arr);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [segments]);

  return (
    <section className="fade-in pt-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 py-2 text-[var(--dim)]">
        <ChevronLeft className="h-5 w-5" aria-hidden /> 返回电台
      </button>

      <div className="flex items-start gap-4">
        <Cover story={story} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-[var(--dim)]">
            {story.kind === "podcast" ? "双人夜话播客" : `${story.mood} · ${story.audience}`}
            {story.chapter > 1 ? ` · 第${story.chapter}章` : ""}
          </p>
          <h1 className="font-story mt-1 text-3xl font-semibold leading-snug">{story.title}</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {story.summary} · 约{estimateMinutes(story)}分钟
            {story.playCount > 0 ? ` · 听过${story.playCount}次` : ""}
          </p>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          onClick={playing ? onPause : onPlay}
          aria-label={playing ? "暂停朗读" : "开始朗读"}
          className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] shadow-lg ${playing ? "moon-playing" : ""}`}
        >
          {playing ? <Pause className="h-7 w-7" aria-hidden /> : <Play className="ml-1 h-7 w-7" aria-hidden />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{playing ? "正在朗读…" : isCurrent && segIndex > 0 ? "已暂停，点月亮继续" : "点月亮开始朗读"}</p>
          <p className="text-sm text-[var(--dim)]">朗读时点任意一句，可以从那里接着听。</p>
        </div>
        <button
          type="button"
          onClick={onFavorite}
          aria-label={story.favorite ? "取消收藏" : "收藏这篇"}
          aria-pressed={story.favorite}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface)]"
        >
          <Heart className="h-5 w-5" fill={story.favorite ? "#d96a8a" : "none"} color={story.favorite ? "#d96a8a" : "currentColor"} aria-hidden />
        </button>
      </div>

      <div className="font-story mt-6 rounded-3xl bg-[var(--surface)] p-5 text-[17px] leading-[1.95] shadow-sm sm:p-7">
        {story.kind === "podcast" && story.lines ? (
          <div className="space-y-4">
            {segments.map((seg, i) => (
              <p key={i} className={seg.speaker === "小星" ? "pl-6" : "pr-6"}>
                <span className={`mr-2 rounded-full px-2 py-0.5 align-middle font-sans text-xs font-medium ${seg.speaker === "阿月" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}>
                  {seg.speaker}
                </span>
                <span
                  ref={i === segIndex ? activeRef : undefined}
                  onClick={() => onSeekSentence(i)}
                  className={`cursor-pointer rounded px-0.5 transition-colors ${i === segIndex && isCurrent ? "bg-[var(--accent-soft)]" : ""}`}
                >
                  {seg.text}
                </span>
              </p>
            ))}
          </div>
        ) : (
          paras.map(([paraIdx, items]) => (
            <p key={paraIdx} className="mb-4 last:mb-0">
              {items.map(({ seg, index }) => (
                <span
                  key={index}
                  ref={index === segIndex ? activeRef : undefined}
                  onClick={() => onSeekSentence(index)}
                  className={`cursor-pointer rounded px-0.5 transition-colors ${index === segIndex && isCurrent ? "bg-[var(--accent-soft)]" : ""}`}
                >
                  {seg.text}
                </span>
              ))}
            </p>
          ))
        )}
        <p className="mt-6 text-center text-sm text-[var(--dim)]">— 晚安 —</p>
      </div>

      {story.kind === "story" && (
        <div className="mt-5 rounded-3xl bg-[var(--surface)] p-5 shadow-sm">
          <h2 className="font-story text-lg font-semibold">想听下一章吗？</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">电台会承接这一章的人物和情节，续写第 {story.chapter + 1} 章。</p>
          <label htmlFor="direction" className="sr-only">下一章的方向（可选）</label>
          <input
            id="direction"
            {...FIELDS.continueStory.direction}
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            placeholder="下一章想发生什么？（可选）比如：去一趟海边"
            className="mt-3 w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => onContinue(direction.trim())}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3.5 font-medium text-[var(--on-accent)] disabled:opacity-60"
          >
            <FastForward className="h-5 w-5" aria-hidden />
            {busy ? "正在续写…" : `续写第 ${story.chapter + 1} 章并开播`}
          </button>
          {busy && <GeneratingNote />}
        </div>
      )}

      <div className="mt-5 pb-2 text-center">
        {confirmDelete ? (
          <span className="inline-flex items-center gap-3 text-sm">
            <span className="text-[var(--dim)]">确定删除这篇？</span>
            <button type="button" onClick={onDelete} className="font-medium text-red-500">确定删除</button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="text-[var(--dim)]">取消</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1 text-sm text-[var(--dim)]">
            <Trash2 className="h-4 w-4" aria-hidden /> 删除这篇
          </button>
        )}
      </div>
    </section>
  );
}

function PlayerBar({ story, playing, segIndex, total, sleepLeft, onToggle, onStop, onSkip, onOpen, onToggleSettings }: {
  story: Story;
  playing: boolean;
  segIndex: number;
  total: number;
  sleepLeft: number;
  onToggle: () => void;
  onStop: () => void;
  onSkip: (delta: number) => void;
  onOpen: () => void;
  onToggleSettings: () => void;
}) {
  const pct = total > 0 ? Math.round(((segIndex + (playing ? 0.5 : 0)) / total) * 100) : 0;
  return (
    <div className="rounded-3xl bg-[var(--night)] px-4 py-3 text-[var(--moon)] shadow-lg">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggle}
          aria-label={playing ? "暂停" : "继续播放"}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] ${playing ? "moon-playing" : ""}`}
        >
          {playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
        </button>
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left" aria-label={`打开正在播放的《${story.title}》`}>
          <span className="font-story block truncate font-semibold">
            {story.chapter > 1 ? `第${story.chapter}章 · ` : ""}{story.title}
          </span>
          <span className="block text-xs opacity-70">
            {playing ? "正在朗读" : "已暂停"} · 第 {Math.min(segIndex + 1, total)}/{total} 句
            {sleepLeft > 0 ? ` · ${Math.floor(sleepLeft / 60)}:${String(sleepLeft % 60).padStart(2, "0")} 后关台` : ""}
          </span>
        </button>
        <span className={`hidden h-5 shrink-0 items-end gap-[3px] sm:flex ${playing ? "" : "eq-paused"}`} aria-hidden>
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className="eq-bar w-[3px] rounded bg-[var(--accent)]" style={{ height: 16, animationDelay: `${n * 0.14}s` }} />
          ))}
        </span>
        <button type="button" onClick={() => onSkip(-3)} aria-label="往回跳几句" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
          <Rewind className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={() => onSkip(3)} aria-label="往前跳几句" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
          <FastForward className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={onStop} aria-label="停止播放" className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 sm:flex">
          <Square className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={onToggleSettings} aria-label="播放设置" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
          <Volume2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="朗读进度">
        <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function PlayerSettings({ rate, onRate, voices, voiceURI, onVoice, continuous, onContinuous, sleepMin, onSleep, ambient, onAmbient, ambientVol, onAmbientVol }: {
  rate: number;
  onRate: (v: number) => void;
  voices: SpeechSynthesisVoice[];
  voiceURI: string;
  onVoice: (v: string) => void;
  continuous: boolean;
  onContinuous: (v: boolean) => void;
  sleepMin: number;
  onSleep: (v: number) => void;
  ambient: Ambient;
  onAmbient: (v: Ambient) => void;
  ambientVol: number;
  onAmbientVol: (v: number) => void;
}) {
  return (
    <div className="fade-in mt-2 max-h-[46vh] space-y-4 overflow-y-auto rounded-3xl bg-[var(--surface)] p-4 shadow">
      <div>
        <label htmlFor="rate" className="flex justify-between text-sm font-medium">
          <span>朗读语速</span>
          <span className="text-[var(--dim)]">{rate.toFixed(2)}×{rate < 0.9 ? " · 催眠档" : ""}</span>
        </label>
        <input
          id="rate"
          aria-label="朗读语速"
          type="range"
          min={0.7}
          max={1.3}
          step={0.01}
          value={rate}
          onChange={(e) => onRate(Number(e.target.value))}
          className="mt-1 w-full"
        />
      </div>

      {voices.length > 0 && (
        <div>
          <label htmlFor="voice" className="text-sm font-medium">朗读声音</label>
          <select
            id="voice"
            value={voiceURI}
            onChange={(e) => onVoice(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5"
          >
            <option value="">系统默认中文声音</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>
            ))}
          </select>
        </div>
      )}

      <div>
        <p className="flex items-center gap-1.5 text-sm font-medium"><Timer className="h-4 w-4" aria-hidden /> 睡眠定时</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {[0, 10, 20, 30, 45, 60].map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={sleepMin === m}
              onClick={() => onSleep(m)}
              className={`rounded-full px-3.5 py-2 text-sm ${sleepMin === m ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--bg)]"}`}
            >
              {m === 0 ? "不定时" : `${m}分钟`}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-sm font-medium">环境音</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {([
            { key: "off", label: "关闭", icon: X },
            { key: "rain", label: "雨声", icon: CloudRain },
            { key: "ocean", label: "海浪", icon: Waves },
            { key: "wind", label: "夜风", icon: Wind },
          ] as const).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={ambient === key}
              onClick={() => onAmbient(key)}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm ${ambient === key ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--bg)]"}`}
            >
              <Icon className="h-4 w-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
        {ambient !== "off" && (
          <div className="mt-2">
            <label htmlFor="ambient-vol" className="text-sm text-[var(--dim)]">环境音音量</label>
            <input
              id="ambient-vol"
              aria-label="环境音音量"
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={ambientVol}
              onChange={(e) => onAmbientVol(Number(e.target.value))}
              className="w-full"
            />
          </div>
        )}
      </div>

      <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
        <span>连播模式<span className="block text-xs font-normal text-[var(--dim)]">讲完自动随机播下一篇，库里没有就现生成</span></span>
        <input
          type="checkbox"
          checked={continuous}
          onChange={(e) => onContinuous(e.target.checked)}
          className="h-6 w-6 shrink-0"
          aria-label="连播模式"
        />
      </label>
    </div>
  );
}
