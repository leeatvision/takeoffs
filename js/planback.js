// Stored PDFs are cleared 30 days after a takeoff's last change (engine ADR 0061); the marks, counts and notes stay.
// This is the card that brings the plan back from a saved copy or the architect's original, and the line that says when
// a takeoff's PDFs will go. The engine takes our own marks off the uploaded copy, so nothing is ever drawn twice.
import { icon } from "./icons.js?v=20261230162148";
import { BUCKET, PART_LIMIT_BYTES } from "./config.js?v=20261230162148";

const day = (d) => new Date(d).toLocaleDateString([], { dateStyle: "medium" });
export const needsPlan = (job) => !!job.plan_purged_at;                   // nothing to show or draw on
export const missesPages = (job) => !!job.plan_missing_pages?.length;     // back, from a copy without every page

/** `use`: { sb, h, toast, invoke, looksLikePdf, splitForUpload, pageCount, firstPage, onStarted }. */
export function planBackCard(use, job) {
  const { sb, h } = use;
  const loading = job.marks_status === "loading";
  const msg = h("div", { class: "small muted", role: "status" });
  const failed = (text) => msg.replaceChildren(h("div", { class: "error" }, text));
  const name = h("span", { class: "drop-text" }, "Choose the PDF");
  const file = h("input", { type: "file", accept: "application/pdf,.pdf", class: "drop-input", "aria-label": "Choose the PDF" });
  file.addEventListener("change", async () => {
    const f = file.files[0];
    if (!f) return;
    name.textContent = f.name; file.disabled = true;
    try {
      msg.textContent = "Checking the file…";
      const bytes = new Uint8Array(await f.arrayBuffer());
      use.looksLikePdf(bytes.slice(0, 1024));
      const say = (t) => (msg.textContent = t);
      const parts = bytes.length <= PART_LIMIT_BYTES ? [{ bytes }] : await use.splitForUpload(bytes, await use.pageCount(bytes), say);
      const id = crypto.randomUUID(), path = (i) => `jobs/${job.id}/uploads/${id}${i ? `-${i + 1}` : ""}.pdf`;
      for (const [i, p] of parts.entries()) {
        say(`Uploading${parts.length > 1 ? ` part ${i + 1} of ${parts.length}` : ""}…`);
        const { error } = await sb.storage.from(BUCKET).upload(path(i), new Blob([p.bytes], { type: "application/pdf" }),
          { contentType: "application/pdf", upsert: false });
        if (error) throw new Error("Upload failed: " + error.message);
      }
      await use.invoke("review-step", { job_id: job.id, step: "restore", path: path(0), more: parts.length - 1 });
      use.onStarted();
    } catch (e) { failed(e.message || String(e)); file.disabled = false; file.value = ""; name.textContent = "Choose the PDF"; }
  });
  if (!loading && /^Couldn't bring the plan back/.test(job.edit_message || "")) failed(job.edit_message);
  const missing = job.plan_missing_pages || [];
  const links = h("div");
  sb.from("drive_saves").select("drive_file_id,saved_name").eq("job_id", job.id).eq("status", "saved").order("made_at", { ascending: false }).limit(1)
    .then(({ data }) => data?.[0] && links.replaceChildren(h("p", { class: "small" }, "The last copy saved to Drive: ",
      h("a", { href: `https://drive.google.com/file/d/${data[0].drive_file_id}/view`, target: "_blank", rel: "noopener" }, data[0].saved_name))));
  const check = !loading && job.plan_check;
  if (check) return h("div", { class: "card plan-back" },
    h("div", { class: "card-head" }, h("h2", {}, icon("search", 16), "Is this the right plan?")),
    h("p", {}, `The PDF you uploaded has the same number and size of pages as "${job.plan_name}" (${job.builder}), but it isn't an exact match. It could be another job's plan, or the same plan saved by another program.`),
    checkFile(use, job, check),
    h("p", { class: "small muted", style: "margin-top:14px" }, "Not the right one? Choose another PDF: a copy saved from this app, or the architect's original."),
    links, h("label", { class: "drop" }, icon("upload", 22), name, file), msg);
  return h("div", { class: "card plan-back" },
    h("div", { class: "card-head" }, h("h2", {}, icon("upload", 16), missing.length ? "Some pages are blank" : "Upload the PDF to edit again")),
    h("p", {}, missing.length
      ? `The copy that was uploaded didn't have ${missing.length === 1 ? "page" : "pages"} ${missing.join(", ")}. Upload an "All pages" copy or the architect's original to fill them in.`
      : `The stored PDF was cleared on ${day(job.plan_purged_at)} to save space. The marks, counts and notes are all still here.`),
    h("p", { class: "small muted" }, "Use a copy saved from this app, or the architect's original plan set. The marks stay as you left them, and marks already drawn in the file are never doubled."),
    links,
    loading ? h("div", { class: "notice" }, "Bringing the plan back (about a minute). You can leave this page.")
      : [h("label", { class: "drop" }, icon("upload", 22), name, file), msg]);
}

/** The first page of the file waiting for a yes, and the button that says yes. Nothing is changed until then. */
function checkFile({ sb, h, invoke, firstPage, onStarted }, job, check) {
  const box = h("div", {}, h("p", { class: "small muted" }, "Opening its first page…"));
  const gone = () => box.replaceChildren(h("div", { class: "error" }, "The uploaded file can't be opened any more. Choose it again below."));
  const yes = h("button", { class: "primary", style: "margin-top:12px" }, "Yes, use this plan");
  const said = h("div", { role: "status" });
  yes.addEventListener("click", async () => {
    yes.disabled = true; said.replaceChildren();
    try { await invoke("review-step", { job_id: job.id, step: "restore", path: check.path, more: check.more || 0, sure: true }); onStarted(); }
    catch (e) { said.replaceChildren(h("div", { class: "error" }, e.message || String(e))); yes.disabled = false; }
  });
  (async () => {
    const { data, error } = await sb.storage.from(BUCKET).download(check.path);
    if (error || !data) return gone();
    const canvas = await firstPage(new Uint8Array(await data.arrayBuffer()), 1200);
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "First page of the PDF you uploaded");
    box.replaceChildren(canvas, yes, said);
  })().catch((e) => { console.warn(e); gone(); });
  return box;
}

/** "The stored PDFs are cleared on Jan 21": shown once the clear-out is on. */
export async function clearsOn({ sb, h }, job, rule) {
  if (!rule?.on || needsPlan(job)) return null;
  const last = (table, col) => sb.from(table).select(col).eq("job_id", job.id).order(col, { ascending: false, nullsFirst: false }).limit(1)
    .then(({ data }) => data?.[0]?.[col]);
  const dates = await Promise.all([last("marks", "updated_at"), last("highlights", "updated_at"), last("corrections", "made_at"), last("runs", "finished_at")]);
  const at = Math.max(...[...dates, job.created_at, job.updated_at, job.edited_at, job.plan_restored_at].filter(Boolean).map(Date.parse));
  const when = Math.max(at + rule.days * 864e5, Date.now());
  return h("p", { class: "small muted" }, `The stored PDFs are cleared around ${day(when)} if nothing changes. Save a copy with "All pages" to be able to edit again later. The marks and counts stay.`);
}
