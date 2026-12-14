// Inline widgets from the show_widget tool (src/catchat/widget.ts).
// - While the tool waits, the widget is live: the answer goes back as the value of the input dialog (JSON).
// - After that, and in an old chat, the widget shows the answer from the tool result, read-only.
// Built-in types use the app's own components. "html" is the model's page in a sandboxed frame (see main.ts).

import { ArcElement, BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, LineController, LineElement, PieController, PointElement, Tooltip } from "chart.js";
import { useEffect, useRef, useState } from "react";

Chart.register(BarController, BarElement, LineController, LineElement, PointElement, PieController, ArcElement, CategoryScale, LinearScale, Legend, Tooltip);

const api = window.catchat;
// MSU colors first, then other colors that are easy to tell apart.
// The show_widget arguments (PARAMS in src/catchat/widget.ts). The model writes them, so a field can be missing.
interface FormField { name: string; label: string; kind?: "text" | "number" | "choice" | "date" | "checkbox"; options?: string[] }
interface QuizQuestion { question: string; options: string[]; answer: number; explain?: string }
export interface WidgetSpec {
  type: string; title?: string; options?: string[]; placeholder?: string; multiline?: boolean;
  min?: number; max?: number; step?: number; value?: number; unit?: string;
  fields?: FormField[]; questions?: QuizQuestion[];
  chart_type?: "bar" | "line" | "pie"; labels?: string[]; series?: { name: string; values: number[] }[];
  columns?: string[]; rows?: (string | number)[][]; html?: string; wait?: boolean;
}
// A form answer: field name -> value.
type FormValues = Record<string, string | number | boolean>;
// The answer of a widget (JSON). Its fields depend on the type. An html page can send any data, also null.
type WidgetAnswer = { choice?: string; choices?: string[]; text?: string; value?: number; picks?: (number | undefined)[]; done?: boolean; [field: string]: unknown } | null;
interface WidgetProps { spec: WidgetSpec; answer?: WidgetAnswer; live?: boolean; onSubmit?: (value: unknown) => void }
// The plan card data (the plan in src/catchat/advising.ts).
export interface PlanSpec {
  advisor: string; message?: string; warnings?: string[];
  terms: { term: string; credits: number; courses: { course: string; title: string; credits: number }[] }[];
}
// The result of advising_submit_plan.
interface PlanResult { submitted?: boolean; confirmation?: string; reply_expected?: string }

const COLORS = ["#002f87", "#d4a017", "#1a7f37", "#c62828", "#6f42c1", "#0b7a8f", "#e36209", "#5a5a5a"];

// The components below call onSubmit only while live, and live means onSubmit is set (Widget).
// spec: the show_widget arguments. answer: the saved answer, or undefined. onSubmit: only while it is live.
// answer is the parsed tool result (App.tsx), so its type is unknown here.
export function Widget({ spec, answer: saved, onSubmit }: { spec: WidgetSpec; answer?: unknown; onSubmit?: (value: unknown) => void }) {
  const answer = saved as WidgetAnswer | undefined;
  const live = !!onSubmit && answer === undefined;
  // Models sometimes put HTML tags in the title. Show the text only.
  const title = String(spec.title ?? "").replace(/<[^>]*>/g, "").trim();
  spec = { ...spec, title };
  const body = (() => {
    switch (spec.type) {
      case "choice": return <Choice spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "multi": return <Multi spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "text": return <TextAnswer spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "slider": return <Slider spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "form": return <Form spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "quiz": return <Quiz spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      case "chart": return <ChartView spec={spec} />;
      case "table": return <Table spec={spec} />;
      case "html": return <HtmlFrame spec={spec} answer={answer} live={live} onSubmit={onSubmit} />;
      default: return <p className="muted">CatChat Desktop cannot show a widget of type "{spec.type}".</p>;
    }
  })();
  return (
    <div className={`widget widget-${spec.type} ${live ? "live" : ""}`}>
      {/* A heading, so a screen reader user can find the widget. */}
      <h3 className="widget-title">{title}</h3>
      <div className="widget-body">{body}</div>
      {!live && answer === undefined && !["chart", "table"].includes(spec.type) && spec.wait !== false && <div className="widget-note">No answer.</div>}
    </div>
  );
}

function Choice({ spec, answer, live, onSubmit }: WidgetProps) {
  const picked = answer?.choice;
  return (
    <div className="widget-options">
      {(spec.options ?? []).map((o) => (
        <button key={o} className={`btn ${picked === o ? "primary" : ""}`} disabled={!live} aria-pressed={picked === o} onClick={() => onSubmit!({ choice: o })}>
          {o}{picked === o && <span className="sr-only"> (your answer)</span>}
        </button>
      ))}
    </div>
  );
}

function Multi({ spec, answer, live, onSubmit }: WidgetProps) {
  const [sel, setSel] = useState<string[]>(answer?.choices ?? []);
  const toggle = (o: string) => setSel((s) => (s.includes(o) ? s.filter((x) => x !== o) : [...s, o]));
  return (
    <>
      {(spec.options ?? []).map((o) => (
        <label key={o} className="widget-check"><input type="checkbox" disabled={!live} checked={sel.includes(o)} onChange={() => toggle(o)} /> {o}</label>
      ))}
      {live && <div className="widget-actions"><button className="btn primary" onClick={() => onSubmit!({ choices: sel })}>Submit</button></div>}
    </>
  );
}

function TextAnswer({ spec, answer, live, onSubmit }: WidgetProps) {
  const [t, setT] = useState(answer?.text ?? "");
  const Field = spec.multiline ? "textarea" : "input";
  return (
    <>
      <Field className="input-field" rows={spec.multiline ? 4 : undefined} value={t} disabled={!live} placeholder={spec.placeholder} aria-label={spec.title || "Your answer"}
        onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => { if (live && e.key === "Enter" && !e.shiftKey && !spec.multiline) onSubmit!({ text: t }); }} />
      {live && <div className="widget-actions"><button className="btn primary" onClick={() => onSubmit!({ text: t })} disabled={!t.trim()}>Submit</button></div>}
    </>
  );
}

function Slider({ spec, answer, live, onSubmit }: WidgetProps) {
  const min = spec.min ?? 0;
  const max = spec.max ?? 100;
  const [v, setV] = useState(answer?.value ?? spec.value ?? min);
  return (
    <>
      <div className="widget-slider">
        <span className="muted">{min}</span>
        <input type="range" min={min} max={max} step={spec.step ?? 1} value={v} disabled={!live} onChange={(e) => setV(Number(e.target.value))}
          aria-label={spec.title || "Value"} aria-valuetext={`${v}${spec.unit ? ` ${spec.unit}` : ""}`} />
        <span className="muted">{max}</span>
        <strong>{v}{spec.unit ? ` ${spec.unit}` : ""}</strong>
      </div>
      {live && <div className="widget-actions"><button className="btn primary" onClick={() => onSubmit!({ value: v })}>Submit</button></div>}
    </>
  );
}

function Form({ spec, answer, live, onSubmit }: WidgetProps) {
  const [vals, setVals] = useState<FormValues>((answer as FormValues | undefined) ?? {});
  const set = (k: string, v: string | number | boolean) => setVals((s) => ({ ...s, [k]: v }));
  return (
    <>
      <div className="widget-form">
        {(spec.fields ?? []).map((f) => (
          <label key={f.name} className="widget-field">
            <span>{f.label}</span>
            {f.kind === "choice" ? (
              <select disabled={!live} value={(vals[f.name] as string | undefined) ?? ""} onChange={(e) => set(f.name, e.target.value)}>
                <option value="" disabled>Select...</option>
                {(f.options ?? []).map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : f.kind === "checkbox" ? (
              <input type="checkbox" disabled={!live} checked={!!vals[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
            ) : (
              <input className="input-field" type={f.kind === "number" ? "number" : f.kind === "date" ? "date" : "text"} disabled={!live}
                value={(vals[f.name] as string | number | undefined) ?? ""} onChange={(e) => set(f.name, f.kind === "number" ? Number(e.target.value) : e.target.value)} />
            )}
          </label>
        ))}
      </div>
      {live && <div className="widget-actions"><button className="btn primary" onClick={() => onSubmit!(vals)}>Submit</button></div>}
    </>
  );
}

// A quiz: the student picks an answer for each question. After Submit, each question shows right or wrong,
// and the explanation. The answer to the model has the choices and the score.
function Quiz({ spec, answer, live, onSubmit }: WidgetProps) {
  const qs = spec.questions ?? [];
  const [picks, setPicks] = useState<(number | undefined)[]>(answer?.picks ?? qs.map(() => undefined));
  const done = answer !== undefined;
  const score = picks.filter((p, i) => p === qs[i]?.answer).length;
  return (
    <>
      {qs.map((q, i) => (
        <fieldset key={i} className="quiz-q">
          <legend className="quiz-question">{i + 1}. {q.question}</legend>
          {q.options.map((o, j) => {
            const mark = done ? (j === q.answer ? "right" : picks[i] === j ? "wrong" : "") : "";
            return (
              <label key={j} className={`widget-check quiz-opt ${mark}`}>
                <input type="radio" name={`q${i}-${spec.title}`} disabled={!live} checked={picks[i] === j}
                  onChange={() => setPicks((p) => p.map((x, k) => (k === i ? j : x)))} /> {o}
                {mark === "right" && <span className="quiz-mark"><span aria-hidden="true">✓</span><span className="sr-only">Correct answer</span></span>}
                {mark === "wrong" && <span className="quiz-mark"><span aria-hidden="true">✗</span><span className="sr-only">Your answer, wrong</span></span>}
              </label>
            );
          })}
          {done && q.explain && <div className="quiz-explain">{q.explain}</div>}
        </fieldset>
      ))}
      {done && <div className="quiz-score">Score: {score} of {qs.length}</div>}
      {live && (
        <div className="widget-actions">
          <button className="btn primary" disabled={picks.some((p) => p === undefined)}
            onClick={() => onSubmit!({ picks, score, of: qs.length, answers: qs.map((q, i) => ({ question: q.question, picked: q.options[picks[i]!], correct: picks[i] === q.answer })) })}>
            Check my answers
          </button>
        </div>
      )}
    </>
  );
}

function ChartView({ spec }: { spec: WidgetSpec }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pie = spec.chart_type === "pie";
    const chart = new Chart(canvas.current!, {
      type: spec.chart_type ?? "bar",
      data: {
        labels: spec.labels ?? [],
        datasets: (spec.series ?? []).map((s, i) => ({
          label: s.name, data: s.values,
          backgroundColor: pie ? (spec.labels ?? []).map((_l, j) => COLORS[j % COLORS.length]) : COLORS[i % COLORS.length],
          borderColor: pie ? "#fff" : COLORS[i % COLORS.length],
          tension: 0.25,
        })),
      },
      options: {
        // The height comes from the width (2:1), so the chart never gets cut off.
        responsive: true, maintainAspectRatio: true, aspectRatio: pie ? 1.6 : 2, animation: false,
        layout: { padding: 4 },
        scales: pie ? undefined : { y: { beginAtZero: true } },
        plugins: { legend: { display: pie || (spec.series ?? []).length > 1 } },
      },
    });
    return () => chart.destroy();
  }, [JSON.stringify(spec)]);
  // A canvas has no text. The name says what the chart is, and a hidden table has the data.
  const series = spec.series ?? [];
  const labels = spec.labels ?? [];
  const summary = `${spec.chart_type ?? "bar"} chart${spec.title ? `: ${spec.title}` : ""}. ${series.length} series, ${labels.length} values. The data is in the table after the chart.`;
  return (
    <div className="widget-chart">
      <canvas ref={canvas} role="img" aria-label={summary} />
      <table className="sr-only">
        <caption>{spec.title || "Chart data"}</caption>
        <thead><tr><th scope="col">Label</th>{series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}</tr></thead>
        <tbody>{labels.map((l, j) => <tr key={j}><th scope="row">{l}</th>{series.map((s) => <td key={s.name}>{s.values?.[j]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Table({ spec }: { spec: WidgetSpec }) {
  return (
    <div className="widget-table">
      <table>
        <thead><tr>{(spec.columns ?? []).map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{(spec.rows ?? []).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// The model's own page, in a sandboxed frame (no network, no app access). It answers with catchat.submit(data).
function HtmlFrame({ spec, answer, live, onSubmit }: WidgetProps) {
  const [url, setUrl] = useState<string | undefined>(undefined);
  const [height, setHeight] = useState(240);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => { api.widgetFrame(spec.html ?? "").then(setUrl); }, [spec.html]);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data?.catchatWidget) return;
      if (e.data.height) setHeight(Math.min(600, Math.max(80, e.data.height + 4)));
      if ("data" in e.data && live) onSubmit!(e.data.data ?? null);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [live, onSubmit]);
  return (
    <>
      {url && <iframe ref={frame} className="widget-frame" src={url} sandbox="allow-scripts" title={spec.title || "Widget"} style={{ height }} />}
      {/* A page that never calls catchat.submit (for example a game) must not keep the agent waiting. */}
      {live && <div className="widget-actions"><button className="btn" onClick={() => onSubmit!({ done: true })} title="Tell the agent that you are done with this page">Done</button></div>}
      {answer !== undefined && !answer?.done && <div className="widget-note">Answer: {JSON.stringify(answer)}</div>}
    </>
  );
}

// The plan card for advising_submit_plan (src/catchat/advising.ts): the plan for each term, the warnings, and the
// note to the advisor. While it waits, it has "Send to advisor" and "Not now". After that, it shows the status.
export function PlanCard({ spec, result, running, onSubmit }: { spec: PlanSpec; result?: PlanResult; running?: boolean; onSubmit?: (value: unknown) => void }) {
  const live = !!onSubmit;
  const total = spec.terms.reduce((a, t) => a + t.credits, 0);
  return (
    <div className={`plan-card ${live ? "live" : ""}`}>
      <div className="plan-head">
        <div className="plan-avatar" aria-hidden="true">{initials(spec.advisor)}</div>
        <div className="plan-to">
          <div className="plan-label">Plan for review</div>
          <div className="plan-advisor">To: {spec.advisor}</div>
        </div>
        <div className="plan-total">{total} credits</div>
      </div>
      <div className="plan-terms">
        {spec.terms.map((t) => (
          <section key={t.term} className="plan-term">
            <div className="plan-term-head"><span>{t.term}</span><span className="plan-badge">{t.credits} cr</span></div>
            {t.courses.map((c) => (
              <div key={c.course} className="plan-course">
                <span className="plan-code">{c.course}</span>
                <span className="plan-title">{c.title}</span>
                <span className="plan-cr">{c.credits}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      {(spec.warnings?.length ?? 0) > 0 && (
        <div className="plan-warnings">
          <strong>Check before you send</strong>
          <ul>{spec.warnings!.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {spec.message && <blockquote className="plan-note">{spec.message}</blockquote>}
      {live && (
        <div className="plan-actions">
          <button className="btn" onClick={() => onSubmit!({ send: false })}>Not now</button>
          <button className="btn primary" onClick={() => onSubmit!({ send: true })}>Send to advisor</button>
        </div>
      )}
      {!live && running && <div className="plan-status">Waiting...</div>}
      {!live && result?.submitted === true && (
        <div className="plan-status sent">Sent. Confirmation <strong>{result.confirmation}</strong>. Expect a reply {result.reply_expected}.</div>
      )}
      {!live && result?.submitted === false && <div className="plan-status">Not sent.</div>}
    </div>
  );
}

function initials(name: string) {
  return String(name ?? "").replace(/\(.*?\)/g, "").replace(/^Dr\.\s*/, "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}
