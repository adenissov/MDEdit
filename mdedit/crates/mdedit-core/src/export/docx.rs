//! The document as a Word file (ARCHITECTURE §10.4; EX-3). The package is written here directly
//! (Office Open XML, WordprocessingML), not with `docx-rs`: footnotes with their own relationships,
//! pictures with alt text, bookmarks for heading links and per-list numbering are each a few lines
//! of XML, and nothing else is needed.
//!
//! | Markdown | Word |
//! |---|---|
//! | Headings 1–6 | built-in styles `Heading1` … `Heading6` (outline levels 0–5), with a bookmark for `#links` |
//! | Paragraph, soft break, hard break | paragraph; space; line break |
//! | Bold, italic, strikethrough, underline, sub-, superscript | run properties |
//! | Inline code; code block | character style `CodeChar`; paragraph style `Code`, one paragraph per line |
//! | Lists, nested; task items | one numbering definition per list, start number honoured; ☐ / ☑ before task items |
//! | Tables | table style `MDEditTable` with a bold, repeated header row and the column alignment |
//! | Links | hyperlinks (external), or to a heading's bookmark (`#anchor`) |
//! | Images | inline pictures with the alt text as their description, scaled to the text width |
//! | Footnotes | Word footnotes, numbered by Word |
//! | Blockquote; alert | style `Quote`; `Quote` with a bold title line |
//! | Horizontal rule | an empty paragraph with a bottom border |
//! | Math, Mermaid | pictures rendered by the page (described by their source) |
//! | Raw HTML | allowed inline tags as formatting; HTML blocks as their text and images |
//! | Front matter, link definitions | omitted (the title goes to the document properties) |

use super::assets::{image_size, Zip};
use super::html::{plain_text, slug, JobKind};
use crate::model::doc::{DocNode, Mark};
use std::collections::HashMap;

/// A picture for the document: PNG, JPEG, GIF or BMP bytes and the size to show it at, in CSS pixels
/// (1/96 inch).
#[derive(Clone, Debug)]
pub struct Picture {
    pub bytes: Vec<u8>,
    pub kind: &'static str,
    pub width: f64,
    pub height: f64,
}

/// What the writer asks its caller for.
pub trait Assets {
    /// A formula or diagram the page rendered.
    fn rendered(&self, kind: &JobKind, src: &str) -> Option<Picture>;
    /// An image of the document by its source as written; `None` when it cannot be shown (missing,
    /// refused, or remote while remote images are blocked): its alt text is written instead.
    fn image(&self, src: &str) -> Option<Picture>;
}

#[derive(Clone, Debug)]
pub struct Page {
    /// Portrait width and height in millimetres.
    pub width: f64,
    pub height: f64,
    pub landscape: bool,
    /// Top, right, bottom, left, in millimetres.
    pub margins: [f64; 4],
}

pub struct Options<'a> {
    pub title: String,
    pub alert_title: &'a dyn Fn(&str) -> String,
    pub page: Page,
    /// Page Setup's header (the title) and footer (the page number, "n / N") on every page.
    pub header: bool,
    pub footer: bool,
}

/// The formulas and diagrams the page must render for a DOCX (no code colours: code is monospace
/// without colours in Word).
pub fn jobs(doc: &DocNode) -> super::html::Jobs {
    let mut jobs = super::html::Jobs::default();
    fn walk(n: &DocNode, jobs: &mut super::html::Jobs) {
        match n.ty.as_str() {
            "math_block" => {
                jobs.add(JobKind::Math { display: true }, n.str("tex"));
            }
            "math_inline" => {
                jobs.add(JobKind::Math { display: n.flag("display") }, n.str("tex"));
            }
            "diagram" => {
                jobs.add(JobKind::Diagram, n.str("src"));
            }
            _ => n.content.iter().for_each(|c| walk(c, jobs)),
        }
    }
    walk(doc, &mut jobs);
    jobs
}

/// XML text: escaped, without the control characters XML 1.0 cannot hold.
fn x(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}
            c => out.push(c),
        }
    }
    out
}

/// XML attribute text: as `x`, with line breaks and tabs as character references, so they read back
/// as written (a diagram's source as alt text; review F11).
fn xa(s: &str) -> String {
    x(s).replace('\n', "&#10;").replace('\r', "&#13;").replace('\t', "&#9;")
}

const EMU_PER_PX: f64 = 9525.0;
const TWIPS_PER_MM: f64 = 1440.0 / 25.4;

#[derive(Default, Clone)]
struct RunStyle {
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    sub: bool,
    sup: bool,
    code: bool,
    highlight: bool,
}

impl RunStyle {
    fn from_marks(marks: &[Mark]) -> RunStyle {
        let mut r = RunStyle::default();
        for m in marks {
            match m.ty.as_str() {
                "strong" => r.bold = true,
                "em" => r.italic = true,
                "strike" => r.strike = true,
                "underline" => r.underline = true,
                "sub" => r.sub = true,
                "sup" => r.sup = true,
                "code" => r.code = true,
                "html_span" => match m.str("tag").to_ascii_lowercase().as_str() {
                    "b" | "strong" => r.bold = true,
                    "i" | "em" | "cite" | "dfn" | "var" => r.italic = true,
                    "del" | "s" | "strike" => r.strike = true,
                    "ins" | "u" => r.underline = true,
                    "sub" => r.sub = true,
                    "sup" => r.sup = true,
                    "code" | "kbd" | "samp" | "tt" => r.code = true,
                    "mark" => r.highlight = true,
                    _ => {}
                },
                _ => {}
            }
        }
        r
    }

    fn xml(&self) -> String {
        let mut p = String::new();
        if self.code {
            p.push_str("<w:rStyle w:val=\"CodeChar\"/>");
        }
        if self.bold {
            p.push_str("<w:b/>");
        }
        if self.italic {
            p.push_str("<w:i/>");
        }
        if self.strike {
            p.push_str("<w:strike/>");
        }
        if self.highlight {
            p.push_str("<w:highlight w:val=\"yellow\"/>");
        }
        if self.underline {
            p.push_str("<w:u w:val=\"single\"/>");
        }
        if self.sub {
            p.push_str("<w:vertAlign w:val=\"subscript\"/>");
        } else if self.sup {
            p.push_str("<w:vertAlign w:val=\"superscript\"/>");
        }
        if p.is_empty() { p } else { format!("<w:rPr>{p}</w:rPr>") }
    }
}

/// One part of the package (the document or the footnotes) with its relationships.
#[derive(Default)]
struct Part {
    xml: String,
    rels: Vec<(String, String, String, bool)>,
}

impl Part {
    fn rel(&mut self, ty: &str, target: &str, external: bool) -> String {
        if let Some((id, ..)) = self.rels.iter().find(|r| r.1 == ty && r.2 == target && r.3 == external) {
            return id.clone();
        }
        let id = format!("rId{}", 100 + self.rels.len());
        self.rels.push((id.clone(), ty.to_string(), target.to_string(), external));
        id
    }
}

const REL_IMAGE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const REL_LINK: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";

/// A list paragraph's numbering: the list's `w:num` id and the level.
#[derive(Clone, Copy)]
struct Num {
    id: usize,
    level: usize,
}

struct Ctx<'a, 'b> {
    assets: &'b dyn Assets,
    opts: &'b Options<'a>,
    /// Each list: ordered, its start, a task list, how many ordered lists it is inside.
    lists: Vec<(bool, u64, bool, usize)>,
    media: Vec<(String, Vec<u8>)>,
    /// Pictures already in the package, by their bytes' hash and length.
    media_index: HashMap<(u64, usize), String>,
    pic_id: usize,
    footnotes: Vec<String>,
    footnote_ids: HashMap<String, usize>,
    defs: HashMap<String, &'b DocNode>,
    bookmarks: HashMap<String, usize>,
    bookmark_id: usize,
    /// The text width in pixels (pictures are scaled down to it).
    text_width: f64,
}

/// Paragraph context: the style and indentation of where a block sits.
#[derive(Clone, Default)]
struct Where {
    /// Inside quotes (and alerts): the `Quote` style, nested deeper by 360 twips each.
    quote: usize,
    /// Inside list items: the item's indentation, for paragraphs after the first.
    list_indent: usize,
    num: Option<Num>,
    /// The first paragraph of a task item starts with its box.
    task: Option<bool>,
    /// Inside a table cell: the column's alignment.
    align: Option<&'static str>,
    footnote: bool,
    /// Ordered lists around this block.
    ol_depth: usize,
}

/// Paragraph properties beyond style, numbering, indentation and alignment.
#[derive(Default)]
struct Extra {
    keep_next: bool,
    bottom_border: bool,
    center: bool,
    after: Option<u32>,
}

pub fn docx(doc: &DocNode, assets: &dyn Assets, opts: &Options) -> Vec<u8> {
    let page = &opts.page;
    let (pw, ph) = if page.landscape { (page.height, page.width) } else { (page.width, page.height) };
    let [mt, mr, mb, ml] = page.margins;
    let text_width = ((pw - ml - mr).max(20.0)) / 25.4 * 96.0;
    let mut defs = HashMap::new();
    collect_defs(doc, &mut defs);
    let mut ctx = Ctx { assets, opts, lists: Vec::new(), media: Vec::new(), media_index: HashMap::new(), pic_id: 1, footnotes: Vec::new(), footnote_ids: HashMap::new(), defs, bookmarks: HashMap::new(), bookmark_id: 1, text_width };
    let mut body = Part::default();
    ctx.blocks(&mut body, &doc.content, &Where::default());
    let tw = |mm: f64| (mm * TWIPS_PER_MM).round() as i64;
    let orient = if page.landscape { " w:orient=\"landscape\"" } else { "" };
    let refs = format!(
        "{}{}",
        if opts.header { "<w:headerReference w:type=\"default\" r:id=\"rId5\"/>" } else { "" },
        if opts.footer { "<w:footerReference w:type=\"default\" r:id=\"rId6\"/>" } else { "" }
    );
    body.xml.push_str(&format!(
        "<w:sectPr>{refs}<w:footnotePr><w:numFmt w:val=\"decimal\"/></w:footnotePr><w:pgSz w:w=\"{}\" w:h=\"{}\"{orient}/><w:pgMar w:top=\"{}\" w:right=\"{}\" w:bottom=\"{}\" w:left=\"{}\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/></w:sectPr>",
        tw(pw),
        tw(ph),
        tw(mt),
        tw(mr),
        tw(mb),
        tw(ml)
    ));
    // Footnotes are written after the body, into their own part with its own relationships.
    let mut notes = Part::default();
    let mut i = 0;
    while i < ctx.footnotes.len() {
        let key = ctx.footnotes[i].clone();
        let def = ctx.defs[&key];
        notes.xml.push_str(&format!("<w:footnote w:id=\"{}\">", i + 1));
        let w = Where { footnote: true, ..Where::default() };
        let start = notes.xml.len();
        ctx.blocks(&mut notes, &def.content, &w);
        if notes.xml.len() == start {
            notes.xml.push_str("<w:p><w:pPr><w:pStyle w:val=\"FootnoteText\"/></w:pPr></w:p>");
        }
        // The footnote's number goes at the start of its first paragraph.
        let mark = "<w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space=\"preserve\"> </w:t></w:r>";
        if let Some(p) = notes.xml[start..].find("</w:pPr>") {
            notes.xml.insert_str(start + p + 8, mark);
        }
        notes.xml.push_str("</w:footnote>");
        i += 1;
    }
    package(&ctx, &body, &notes, opts)
}

fn collect_defs<'b>(n: &'b DocNode, defs: &mut HashMap<String, &'b DocNode>) {
    for c in &n.content {
        if c.ty == "footnote_def" {
            defs.entry(c.str("label").to_lowercase()).or_insert(c);
        }
        if !c.is_text() {
            collect_defs(c, defs);
        }
    }
}

impl<'a, 'b> Ctx<'a, 'b> {
    fn blocks(&mut self, part: &mut Part, blocks: &'b [DocNode], w: &Where) {
        for (i, b) in blocks.iter().enumerate() {
            if i > 0 {
                Self::separate(part, &blocks[i - 1], b);
            }
            // Only the first paragraph of a list item carries its number (and its box).
            let w = if i == 0 { w.clone() } else { Where { num: None, task: None, ..w.clone() } };
            self.block(part, b, &w);
        }
    }

    /// Two code blocks in a row would read as one shaded block: a thin empty line between them
    /// (review F11).
    fn separate(part: &mut Part, before: &DocNode, next: &DocNode) {
        let code = |n: &DocNode| matches!(n.ty.as_str(), "code_block" | "raw_block");
        if code(before) && code(next) {
            part.xml.push_str("<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"120\" w:lineRule=\"exact\"/></w:pPr></w:p>");
        }
    }

    /// `w:pPr`, its children in the schema's order (CT_PPrBase: pStyle, keepNext, numPr, pBdr,
    /// spacing, ind, jc; review F7).
    fn ppr(&self, style: Option<&str>, w: &Where, extra: Extra) -> String {
        let mut p = String::new();
        let style = style.map(String::from).or_else(|| if w.footnote { Some("FootnoteText".into()) } else if w.quote > 0 { Some("Quote".into()) } else { None });
        if let Some(s) = style {
            p.push_str(&format!("<w:pStyle w:val=\"{s}\"/>"));
        }
        if extra.keep_next {
            p.push_str("<w:keepNext/>");
        }
        if let Some(n) = w.num {
            p.push_str(&format!("<w:numPr><w:ilvl w:val=\"{}\"/><w:numId w:val=\"{}\"/></w:numPr>", n.level, n.id));
        }
        if extra.bottom_border {
            p.push_str("<w:pBdr><w:bottom w:val=\"single\" w:sz=\"12\" w:space=\"1\" w:color=\"D1D9E0\"/></w:pBdr>");
        }
        if let Some(after) = extra.after {
            p.push_str(&format!("<w:spacing w:after=\"{after}\"/>"));
        }
        let indent = w.quote * 360 + w.list_indent;
        if w.num.is_none() && indent > 0 {
            p.push_str(&format!("<w:ind w:left=\"{indent}\"/>"));
        } else if w.num.is_some() && w.quote > 0 {
            p.push_str(&format!("<w:ind w:left=\"{}\" w:hanging=\"360\"/>", indent));
        }
        if let Some(a) = if extra.center { Some("center") } else { w.align } {
            p.push_str(&format!("<w:jc w:val=\"{a}\"/>"));
        }
        format!("<w:pPr>{p}</w:pPr>")
    }

    fn block(&mut self, part: &mut Part, n: &'b DocNode, w: &Where) {
        match n.ty.as_str() {
            "paragraph" => {
                if n.content.is_empty() && w.num.is_none() {
                    return;
                }
                part.xml.push_str("<w:p>");
                part.xml.push_str(&self.ppr(None, w, Extra::default()));
                if let Some(checked) = w.task {
                    part.xml.push_str(&format!("<w:r><w:t xml:space=\"preserve\">{} </w:t></w:r>", if checked { '\u{2611}' } else { '\u{2610}' }));
                }
                self.inlines(part, &n.content, &[]);
                part.xml.push_str("</w:p>");
            }
            "heading" => {
                let level = n.num("level").unwrap_or(1).clamp(1, 6);
                let name = self.bookmark(&slug(&plain_text(n)));
                part.xml.push_str("<w:p>");
                part.xml.push_str(&self.ppr(Some(&format!("Heading{level}")), &Where { footnote: false, ..w.clone() }, Extra::default()));
                let id = self.bookmark_id;
                self.bookmark_id += 1;
                part.xml.push_str(&format!("<w:bookmarkStart w:id=\"{id}\" w:name=\"{name}\"/>"));
                self.inlines(part, &n.content, &[]);
                part.xml.push_str(&format!("<w:bookmarkEnd w:id=\"{id}\"/>"));
                part.xml.push_str("</w:p>");
            }
            "blockquote" => {
                let inner = Where { quote: w.quote + 1, num: None, task: None, ..w.clone() };
                self.blocks(part, &n.content, &inner);
            }
            "alert" => {
                let inner = Where { quote: w.quote + 1, num: None, task: None, ..w.clone() };
                let title = (self.opts.alert_title)(n.str("kind"));
                part.xml.push_str("<w:p>");
                part.xml.push_str(&self.ppr(None, &inner, Extra { keep_next: true, ..Extra::default() }));
                part.xml.push_str(&format!("<w:r><w:rPr><w:b/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", x(&title)));
                self.blocks(part, &n.content, &inner);
            }
            "bullet_list" | "ordered_list" => {
                let ordered = n.ty == "ordered_list";
                let tasks = n.content.iter().any(|i| i.attrs.get("checked").is_some_and(|c| !c.is_null()));
                let start = n.num("start").unwrap_or(1);
                self.lists.push((ordered, start, tasks && !ordered, w.ol_depth));
                let id = self.lists.len();
                let level = w.num.map_or(0, |n| n.level + 1).min(8);
                let level = if w.list_indent > 0 && w.num.is_none() { (w.list_indent / 360).saturating_sub(1).min(8) } else { level };
                for item in &n.content {
                    let checked = item.attrs.get("checked").and_then(serde_json::Value::as_bool);
                    let inner = Where { num: Some(Num { id, level }), task: checked, list_indent: 720 + level * 360, ol_depth: w.ol_depth + usize::from(ordered), ..w.clone() };
                    if item.content.is_empty() {
                        part.xml.push_str("<w:p>");
                        part.xml.push_str(&self.ppr(None, &inner, Extra::default()));
                        part.xml.push_str("</w:p>");
                        continue;
                    }
                    // An item that starts with something other than a paragraph gets an empty numbered line.
                    if item.content[0].ty != "paragraph" {
                        part.xml.push_str("<w:p>");
                        part.xml.push_str(&self.ppr(None, &inner, Extra::default()));
                        part.xml.push_str("</w:p>");
                        let rest = Where { num: None, task: None, ..inner.clone() };
                        self.blocks_nested(part, &item.content, &rest, Num { id, level });
                    } else {
                        self.block(part, &item.content[0], &inner);
                        let rest = Where { num: None, task: None, ..inner.clone() };
                        self.blocks_nested(part, &item.content[1..], &rest, Num { id, level });
                    }
                }
            }
            "code_block" => self.code_lines(part, &n.text_content(), w),
            "raw_block" => self.code_lines(part, n.str("src"), w),
            "math_block" | "diagram" => {
                let (kind, src) = if n.ty == "diagram" { (JobKind::Diagram, n.str("src")) } else { (JobKind::Math { display: true }, n.str("tex")) };
                part.xml.push_str("<w:p>");
                part.xml.push_str(&self.ppr(None, w, Extra { center: true, ..Extra::default() }));
                match self.assets.rendered(&kind, src) {
                    Some(pic) => {
                        let descr = if n.ty == "diagram" { format!("Diagram: {}", src.trim()) } else { src.trim().to_string() };
                        let run = self.picture(part, &pic, &descr);
                        part.xml.push_str(&run);
                    }
                    None => part.xml.push_str(&format!("<w:r><w:rPr><w:rStyle w:val=\"CodeChar\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>", x(src))),
                }
                part.xml.push_str("</w:p>");
            }
            "html_block" => self.html_block(part, n.str("src"), w),
            "table" => self.table(part, n, w),
            "horizontal_rule" => {
                part.xml.push_str("<w:p>");
                part.xml.push_str(&self.ppr(None, w, Extra { bottom_border: true, ..Extra::default() }));
                part.xml.push_str("</w:p>");
            }
            "front_matter" | "link_defs" | "footnote_def" => {}
            _ => self.blocks(part, &n.content, w),
        }
    }

    /// The blocks of a list item after its first paragraph: indented to the item, nested lists one
    /// level deeper.
    fn blocks_nested(&mut self, part: &mut Part, blocks: &'b [DocNode], w: &Where, item: Num) {
        for (i, b) in blocks.iter().enumerate() {
            if i > 0 {
                Self::separate(part, &blocks[i - 1], b);
            }
            if crate::model::doc::is_list(&b.ty) {
                let nested = Where { num: Some(item), task: None, list_indent: 0, ..w.clone() };
                // `block` takes the level from `num`, then clears it for each item's paragraphs.
                self.list_in(part, b, &nested);
            } else {
                self.block(part, b, w);
            }
        }
    }

    fn list_in(&mut self, part: &mut Part, list: &'b DocNode, w: &Where) {
        self.block(part, list, w);
    }

    fn code_lines(&mut self, part: &mut Part, text: &str, w: &Where) {
        let text = text.strip_suffix('\n').unwrap_or(text);
        let count = text.split('\n').count();
        for (k, line) in text.split('\n').enumerate() {
            part.xml.push_str("<w:p>");
            // The block's last line keeps the space after a paragraph.
            let extra = Extra { after: (k + 1 == count).then_some(160), ..Extra::default() };
            part.xml.push_str(&self.ppr(Some("Code"), &Where { num: None, ..w.clone() }, extra));
            let mut runs = String::new();
            for (i, seg) in line.split('\t').enumerate() {
                if i > 0 {
                    runs.push_str("<w:tab/>");
                }
                if !seg.is_empty() {
                    runs.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t>", x(seg)));
                }
            }
            if !runs.is_empty() {
                part.xml.push_str(&format!("<w:r>{runs}</w:r>"));
            }
            part.xml.push_str("</w:p>");
        }
    }

    /// An HTML block: its text and images in their order, a paragraph per line or block element
    /// (§10.4; review F11). The HTML is the export sanitizer's, so exactly the images the other
    /// formats show.
    fn html_block(&mut self, part: &mut Part, src: &str, w: &Where) {
        enum Piece {
            Text(String),
            Image(String, String),
        }
        let seen = std::sync::Mutex::new(Vec::new());
        let mark = |s: &str| {
            let mut v = seen.lock().expect("not poisoned");
            v.push(s.to_string());
            Some(format!("mdedit-image-{}", v.len() - 1))
        };
        let clean = super::sanitize::sanitize_export(src, &mark);
        let sources = seen.into_inner().unwrap_or_default();
        let mut lines: Vec<Vec<Piece>> = vec![Vec::new()];
        let mut rest = clean.as_str();
        const BREAKS: [&str; 22] = ["br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8", "pre", "blockquote", "ul", "ol", "table", "dl", "dt", "dd", "details"];
        while !rest.is_empty() {
            let Some(i) = rest.find('<') else {
                lines.last_mut().expect("one").push(Piece::Text(super::inert::decode_entities(&rest.replace("&nbsp;", "\u{a0}"))));
                break;
            };
            if i > 0 {
                lines.last_mut().expect("one").push(Piece::Text(super::inert::decode_entities(&rest[..i].replace("&nbsp;", "\u{a0}"))));
            }
            let end = rest[i..].find('>').map_or(rest.len(), |e| i + e + 1);
            let tag = &rest[i..end];
            let name: String = tag.trim_start_matches(['<', '/']).chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
            if name == "img" {
                let attr = |key: &str| {
                    let k = format!(" {key}=\"");
                    tag.find(&k).map(|p| {
                        let v = &tag[p + k.len()..];
                        super::inert::decode_entities(&v[..v.find('"').unwrap_or(v.len())])
                    })
                };
                let index = attr("src").and_then(|v| v.strip_prefix("mdedit-image-").and_then(|n| n.parse::<usize>().ok()));
                if let Some(src) = index.and_then(|n| sources.get(n)) {
                    lines.last_mut().expect("one").push(Piece::Image(src.clone(), attr("alt").unwrap_or_default()));
                }
            } else if BREAKS.contains(&name.as_str()) {
                lines.push(Vec::new());
            }
            rest = &rest[end..];
        }
        for line in lines {
            let empty = line.iter().all(|p| matches!(p, Piece::Text(t) if t.trim().is_empty()));
            if empty {
                continue;
            }
            part.xml.push_str("<w:p>");
            part.xml.push_str(&self.ppr(None, w, Extra::default()));
            let n = line.len();
            for (k, piece) in line.into_iter().enumerate() {
                match piece {
                    Piece::Text(t) => {
                        let t = t.replace(['\r', '\n'], " ");
                        let t = if k == 0 { t.trim_start().to_string() } else { t };
                        let t = if k + 1 == n { t.trim_end().to_string() } else { t };
                        self.text_run(part, &t, &RunStyle::default());
                    }
                    Piece::Image(src, alt) => match self.assets.image(&src) {
                        Some(pic) => {
                            let run = self.picture(part, &pic, &alt);
                            part.xml.push_str(&run);
                        }
                        None => self.text_run(part, &format!("[{}]", if alt.is_empty() { "image" } else { alt.as_str() }), &RunStyle { italic: true, ..RunStyle::default() }),
                    },
                }
            }
            part.xml.push_str("</w:p>");
        }
    }

    fn table(&mut self, part: &mut Part, n: &'b DocNode, w: &Where) {
        let aligns: Vec<Option<String>> = n.attrs.get("aligns").and_then(serde_json::Value::as_array).map(|a| a.iter().map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
        let cols = n.content.iter().map(|r| r.content.len()).max().unwrap_or(1).max(1);
        part.xml.push_str("<w:tbl><w:tblPr><w:tblStyle w:val=\"MDEditTable\"/><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblLook w:val=\"04A0\" w:firstRow=\"1\" w:lastRow=\"0\" w:firstColumn=\"0\" w:lastColumn=\"0\" w:noHBand=\"1\" w:noVBand=\"1\"/></w:tblPr><w:tblGrid>");
        for _ in 0..cols {
            part.xml.push_str("<w:gridCol/>");
        }
        part.xml.push_str("</w:tblGrid>");
        for (r, row) in n.content.iter().enumerate() {
            part.xml.push_str("<w:tr>");
            if r == 0 {
                part.xml.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            for c in 0..cols {
                part.xml.push_str("<w:tc><w:tcPr><w:tcW w:w=\"0\" w:type=\"auto\"/></w:tcPr><w:p>");
                let align = match aligns.get(c).cloned().flatten().as_deref() {
                    Some("center") => Some("center"),
                    Some("right") => Some("right"),
                    Some("left") => Some("left"),
                    _ => None,
                };
                let cw = Where { align, num: None, task: None, quote: 0, list_indent: 0, ..w.clone() };
                part.xml.push_str(&self.ppr(Some("TableText"), &cw, Extra::default()));
                if let Some(cell) = row.content.get(c) {
                    let marks = if r == 0 { vec![Mark::new("strong")] } else { Vec::new() };
                    self.inlines(part, &cell.content, &marks);
                }
                part.xml.push_str("</w:p></w:tc>");
            }
            part.xml.push_str("</w:tr>");
        }
        part.xml.push_str("</w:tbl>");
        // Word needs a paragraph between two tables, and after a table at the end of a cell.
        part.xml.push_str("<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\"/></w:pPr></w:p>");
    }

    fn bookmark(&mut self, slug: &str) -> String {
        let base: String = slug.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(36).collect();
        let base = format!("h_{base}");
        let n = self.bookmarks.entry(base.clone()).or_insert(0);
        *n += 1;
        if *n == 1 { base } else { format!("{base}{}", *n - 1) }
    }

    fn text_run(&self, part: &mut Part, text: &str, style: &RunStyle) {
        if text.is_empty() {
            return;
        }
        let mut runs = String::new();
        for (i, seg) in text.split('\t').enumerate() {
            if i > 0 {
                runs.push_str("<w:tab/>");
            }
            if !seg.is_empty() {
                runs.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t>", x(seg)));
            }
        }
        part.xml.push_str(&format!("<w:r>{}{runs}</w:r>", style.xml()));
    }

    fn inlines(&mut self, part: &mut Part, items: &'b [DocNode], extra: &[Mark]) {
        let mut i = 0;
        while i < items.len() {
            let link = items[i].marks.iter().find(|m| m.ty == "link").cloned();
            match link {
                Some(l) => {
                    // The run of items with this link becomes one hyperlink.
                    let mut j = i;
                    while j < items.len() && items[j].marks.iter().any(|m| *m == l) {
                        j += 1;
                    }
                    let href = l.str("href");
                    let open = if let Some(anchor) = href.strip_prefix('#') {
                        let name = format!("h_{}", slug(anchor).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(36).collect::<String>());
                        format!("<w:hyperlink w:anchor=\"{}\" w:history=\"1\">", x(&name))
                    } else if let Some(target) = super::sanitize::export_href(href) {
                        // A valid URI reference, or no link (review F1, F8).
                        let id = part.rel(REL_LINK, &target, true);
                        format!("<w:hyperlink r:id=\"{id}\" w:history=\"1\">")
                    } else {
                        String::new()
                    };
                    part.xml.push_str(&open);
                    for item in &items[i..j] {
                        let mut marks: Vec<Mark> = extra.to_vec();
                        marks.extend(item.marks.iter().filter(|m| m.ty != "link").cloned());
                        self.inline(part, item, &marks, !open.is_empty());
                    }
                    if !open.is_empty() {
                        part.xml.push_str("</w:hyperlink>");
                    }
                    i = j;
                }
                None => {
                    let mut marks: Vec<Mark> = extra.to_vec();
                    marks.extend(items[i].marks.iter().cloned());
                    self.inline(part, &items[i], &marks, false);
                    i += 1;
                }
            }
        }
    }

    fn inline(&mut self, part: &mut Part, n: &'b DocNode, marks: &[Mark], link: bool) {
        let mut style = RunStyle::from_marks(marks);
        match n.ty.as_str() {
            "text" => {
                if link && !style.code {
                    part.xml.push_str(&format!("<w:r>{}", style.xml().replace("<w:rPr>", "<w:rPr><w:rStyle w:val=\"Hyperlink\"/>").replace("<w:rPr></w:rPr>", "")));
                    if style.xml().is_empty() {
                        part.xml.push_str("<w:rPr><w:rStyle w:val=\"Hyperlink\"/></w:rPr>");
                    }
                    part.xml.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t></w:r>", x(n.txt())));
                } else {
                    self.text_run(part, n.txt(), &style);
                }
            }
            "softbreak" => self.text_run(part, " ", &style),
            "hard_break" => part.xml.push_str("<w:r><w:br/></w:r>"),
            "image" => {
                let alt = n.str("alt");
                match self.assets.image(n.str("src")) {
                    Some(mut pic) => {
                        if let Some(w) = n.num("width").filter(|w| *w > 0) {
                            let ratio = pic.height / pic.width.max(1.0);
                            pic.width = w as f64;
                            pic.height = w as f64 * ratio;
                        }
                        let run = self.picture(part, &pic, alt);
                        part.xml.push_str(&run);
                    }
                    None => {
                        style.italic = true;
                        self.text_run(part, &format!("[{}]", if alt.is_empty() { "image" } else { alt }), &style);
                    }
                }
            }
            "math_inline" => {
                let kind = JobKind::Math { display: n.flag("display") };
                match self.assets.rendered(&kind, n.str("tex")) {
                    Some(pic) => {
                        let run = self.picture(part, &pic, n.str("tex"));
                        part.xml.push_str(&run);
                    }
                    None => {
                        style.code = true;
                        self.text_run(part, n.str("tex"), &style);
                    }
                }
            }
            "footnote_ref" => {
                let key = n.str("label").to_lowercase();
                if !self.defs.contains_key(&key) {
                    self.text_run(part, &format!("[^{}]", n.str("label")), &style);
                    return;
                }
                let id = match self.footnote_ids.get(&key) {
                    Some(id) => *id,
                    None => {
                        self.footnotes.push(key.clone());
                        let id = self.footnotes.len();
                        self.footnote_ids.insert(key, id);
                        id
                    }
                };
                part.xml.push_str(&format!("<w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/></w:rPr><w:footnoteReference w:id=\"{id}\"/></w:r>"));
            }
            "html_inline" => {
                for src in super::assets::html_image_sources(n.str("src")) {
                    if let Some(pic) = self.assets.image(&src) {
                        let run = self.picture(part, &pic, "");
                        part.xml.push_str(&run);
                    }
                }
            }
            _ => self.inlines(part, &n.content, marks),
        }
    }

    /// An inline picture run, scaled down to the text width; `descr` is its alt text.
    fn picture(&mut self, part: &mut Part, pic: &Picture, descr: &str) -> String {
        let key = (fnv(&pic.bytes), pic.bytes.len());
        let name = match self.media_index.get(&key) {
            Some(n) => n.clone(),
            None => {
                let n = format!("image{}.{}", self.media.len() + 1, if pic.kind == "jpeg" { "jpg" } else { pic.kind });
                self.media.push((n.clone(), pic.bytes.clone()));
                self.media_index.insert(key, n.clone());
                n
            }
        };
        let rid = part.rel(REL_IMAGE, &format!("media/{name}"), false);
        let (mut w, mut h) = (pic.width.max(1.0), pic.height.max(1.0));
        if w > self.text_width {
            h *= self.text_width / w;
            w = self.text_width;
        }
        let (cx, cy) = ((w * EMU_PER_PX).round() as u64, (h * EMU_PER_PX).round() as u64);
        let id = self.pic_id;
        self.pic_id += 1;
        let descr = xa(descr);
        format!(
            "<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{id}\" name=\"Picture {id}\" descr=\"{descr}\"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" noChangeAspect=\"1\"/></wp:cNvGraphicFramePr><a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:nvPicPr><pic:cNvPr id=\"{id}\" name=\"{name}\" descr=\"{descr}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
        )
    }
}

fn fnv(b: &[u8]) -> u64 {
    b.iter().fold(0xcbf29ce484222325u64, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3))
}

/// A picture from image bytes Word shows, at their pixel size.
pub fn picture_of(bytes: Vec<u8>) -> Option<Picture> {
    let kind = super::assets::image_kind(&bytes).filter(|k| super::assets::word_shows(k))?;
    let (w, h) = image_size(&bytes)?;
    (w > 0 && h > 0).then(|| Picture { bytes, kind, width: w as f64, height: h as f64 })
}

const NS: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\"";

fn rels_xml(rels: &[(String, String, String, bool)], fixed: &str) -> String {
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
    s.push_str(fixed);
    for (id, ty, target, external) in rels {
        let mode = if *external { " TargetMode=\"External\"" } else { "" };
        s.push_str(&format!("<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"{mode}/>", x(target)));
    }
    s.push_str("</Relationships>");
    s
}

fn numbering_xml(lists: &[(bool, u64, bool, usize)]) -> String {
    let mut s = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:numbering {NS}>");
    const BULLETS: [&str; 3] = ["\u{2022}", "\u{25e6}", "\u{25aa}"];
    // GitHub's style sheet: `ol`, `ol ol` lower-roman, `ol ol ol` lower-alpha.
    const FORMATS: [&str; 3] = ["decimal", "lowerRoman", "lowerLetter"];
    for (i, (ordered, start, task, depth)) in lists.iter().enumerate() {
        s.push_str(&format!("<w:abstractNum w:abstractNumId=\"{i}\"><w:multiLevelType w:val=\"hybridMultilevel\"/>"));
        for lvl in 0..9 {
            let left = 720 + lvl * 360;
            let (fmt, text) = if *task {
                ("none".to_string(), String::new())
            } else if *ordered {
                (FORMATS[depth % 3].to_string(), format!("%{}.", lvl + 1))
            } else {
                ("bullet".to_string(), BULLETS[lvl % 3].to_string())
            };
            let st = if lvl == 0 || *ordered { *start } else { 1 };
            s.push_str(&format!("<w:lvl w:ilvl=\"{lvl}\"><w:start w:val=\"{st}\"/><w:numFmt w:val=\"{fmt}\"/><w:lvlText w:val=\"{}\"/><w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"{left}\" w:hanging=\"360\"/></w:pPr></w:lvl>", x(&text)));
        }
        s.push_str("</w:abstractNum>");
    }
    for i in 0..lists.len() {
        s.push_str(&format!("<w:num w:numId=\"{}\"><w:abstractNumId w:val=\"{i}\"/></w:num>", i + 1));
    }
    s.push_str("</w:numbering>");
    s
}

fn styles_xml() -> String {
    let heading = |n: usize, size: u32, color: &str| {
        format!(
            "<w:style w:type=\"paragraph\" w:styleId=\"Heading{n}\"><w:name w:val=\"heading {n}\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:uiPriority w:val=\"9\"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before=\"360\" w:after=\"120\"/><w:outlineLvl w:val=\"{}\"/></w:pPr><w:rPr><w:b/><w:color w:val=\"{color}\"/><w:sz w:val=\"{size}\"/><w:szCs w:val=\"{size}\"/></w:rPr></w:style>",
            n - 1
        )
    };
    let mut s = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:styles {NS}>");
    s.push_str("<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Segoe UI\" w:hAnsi=\"Segoe UI\" w:eastAsia=\"Segoe UI\" w:cs=\"Segoe UI\"/><w:sz w:val=\"21\"/><w:szCs w:val=\"21\"/><w:lang w:val=\"en-US\"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"160\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>");
    s.push_str("<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/><w:rPr><w:color w:val=\"1F2328\"/></w:rPr></w:style>");
    for (n, size) in [(1, 40), (2, 32), (3, 26), (4, 22), (5, 20), (6, 19)] {
        s.push_str(&heading(n, size, if n == 6 { "59636E" } else { "1F2328" }));
    }
    s.push_str("<w:style w:type=\"paragraph\" w:styleId=\"Quote\"><w:name w:val=\"Quote\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:uiPriority w:val=\"29\"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val=\"single\" w:sz=\"24\" w:space=\"8\" w:color=\"D1D9E0\"/></w:pBdr><w:ind w:left=\"360\"/></w:pPr><w:rPr><w:color w:val=\"59636E\"/></w:rPr></w:style>");
    s.push_str("<w:style w:type=\"paragraph\" w:customStyle=\"1\" w:styleId=\"Code\"><w:name w:val=\"Code\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/><w:pPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F6F8FA\"/><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/><w:contextualSpacing/></w:pPr><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:eastAsia=\"Consolas\" w:cs=\"Consolas\"/><w:sz w:val=\"19\"/><w:szCs w:val=\"19\"/></w:rPr></w:style>");
    s.push_str("<w:style w:type=\"character\" w:customStyle=\"1\" w:styleId=\"CodeChar\"><w:name w:val=\"Code Char\"/><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:eastAsia=\"Consolas\" w:cs=\"Consolas\"/><w:sz w:val=\"19\"/><w:szCs w:val=\"19\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"EFF1F3\"/></w:rPr></w:style>");
    s.push_str("<w:style w:type=\"character\" w:styleId=\"Hyperlink\"><w:name w:val=\"Hyperlink\"/><w:uiPriority w:val=\"99\"/><w:unhideWhenUsed/><w:rPr><w:color w:val=\"0969DA\"/><w:u w:val=\"single\"/></w:rPr></w:style>");
    for (id, name) in [("Header", "header"), ("Footer", "footer")] {
        s.push_str(&format!("<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/><w:basedOn w:val=\"Normal\"/><w:uiPriority w:val=\"99\"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:rPr><w:color w:val=\"59636E\"/><w:sz w:val=\"18\"/><w:szCs w:val=\"18\"/></w:rPr></w:style>"));
    }
    s.push_str("<w:style w:type=\"paragraph\" w:styleId=\"FootnoteText\"><w:name w:val=\"footnote text\"/><w:basedOn w:val=\"Normal\"/><w:uiPriority w:val=\"99\"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:rPr><w:sz w:val=\"18\"/><w:szCs w:val=\"18\"/></w:rPr></w:style>");
    s.push_str("<w:style w:type=\"character\" w:styleId=\"FootnoteReference\"><w:name w:val=\"footnote reference\"/><w:uiPriority w:val=\"99\"/><w:unhideWhenUsed/><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr></w:style>");
    s.push_str("<w:style w:type=\"paragraph\" w:customStyle=\"1\" w:styleId=\"TableText\"><w:name w:val=\"Table Text\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:spacing w:before=\"40\" w:after=\"40\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr></w:style>");
    s.push_str("<w:style w:type=\"table\" w:customStyle=\"1\" w:styleId=\"MDEditTable\"><w:name w:val=\"MDEdit Table\"/><w:tblPr><w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/><w:left w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D1D9E0\"/></w:tblBorders><w:tblCellMar><w:left w:w=\"108\" w:type=\"dxa\"/><w:right w:w=\"108\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type=\"firstRow\"><w:rPr><w:b/></w:rPr><w:tcPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F6F8FA\"/></w:tcPr></w:tblStylePr></w:style>");
    s.push_str("</w:styles>");
    s
}

fn package(ctx: &Ctx, body: &Part, notes: &Part, opts: &Options) -> Vec<u8> {
    let mut zip = Zip::default();
    let mut types = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>");
    for (ext, ct) in [("png", "image/png"), ("jpg", "image/jpeg"), ("gif", "image/gif"), ("bmp", "image/bmp")] {
        types.push_str(&format!("<Default Extension=\"{ext}\" ContentType=\"{ct}\"/>"));
    }
    types.push_str("<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/><Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/><Override PartName=\"/word/numbering.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml\"/><Override PartName=\"/word/footnotes.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml\"/><Override PartName=\"/word/settings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml\"/><Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/><Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/>");
    if opts.header {
        types.push_str("<Override PartName=\"/word/header1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml\"/>");
    }
    if opts.footer {
        types.push_str("<Override PartName=\"/word/footer1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml\"/>");
    }
    types.push_str("</Types>");
    zip.add("[Content_Types].xml", types.as_bytes());
    zip.add("_rels/.rels", b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties\" Target=\"docProps/app.xml\"/></Relationships>");
    zip.add(
        "docProps/core.xml",
        format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>{}</dc:title></cp:coreProperties>", x(&opts.title)).as_bytes(),
    );
    zip.add("docProps/app.xml", b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\"><Application>MDEdit</Application></Properties>");
    zip.add("word/document.xml", format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:document {NS}><w:body>{}</w:body></w:document>", body.xml).as_bytes());
    zip.add("word/styles.xml", styles_xml().as_bytes());
    zip.add("word/numbering.xml", numbering_xml(&ctx.lists).as_bytes());
    zip.add("word/settings.xml", format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:settings {NS}><w:defaultTabStop w:val=\"720\"/><w:footnotePr><w:footnote w:id=\"-1\"/><w:footnote w:id=\"0\"/></w:footnotePr><w:compat><w:compatSetting w:name=\"compatibilityMode\" w:uri=\"http://schemas.microsoft.com/office/word\" w:val=\"15\"/></w:compat></w:settings>").as_bytes());
    zip.add(
        "word/footnotes.xml",
        format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:footnotes {NS}><w:footnote w:type=\"separator\" w:id=\"-1\"><w:p><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:pPr><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>{}</w:footnotes>", notes.xml).as_bytes(),
    );
    let fixed = "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering\" Target=\"numbering.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes\" Target=\"footnotes.xml\"/><Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"settings.xml\"/>";
    let mut fixed = fixed.to_string();
    if opts.header {
        fixed.push_str("<Relationship Id=\"rId5\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/header\" Target=\"header1.xml\"/>");
        zip.add("word/header1.xml", format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:hdr {NS}><w:p><w:pPr><w:pStyle w:val=\"Header\"/><w:jc w:val=\"center\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p></w:hdr>", x(&opts.title)).as_bytes());
    }
    if opts.footer {
        fixed.push_str("<Relationship Id=\"rId6\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer\" Target=\"footer1.xml\"/>");
        let field = |name: &str| format!("<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> {name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r>");
        zip.add("word/footer1.xml", format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:ftr {NS}><w:p><w:pPr><w:pStyle w:val=\"Footer\"/><w:jc w:val=\"center\"/></w:pPr>{}<w:r><w:t xml:space=\"preserve\"> / </w:t></w:r>{}</w:p></w:ftr>", field("PAGE"), field("NUMPAGES")).as_bytes());
    }
    zip.add("word/_rels/document.xml.rels", rels_xml(&body.rels, &fixed).as_bytes());
    zip.add("word/_rels/footnotes.xml.rels", rels_xml(&notes.rels, "").as_bytes());
    for (name, bytes) in &ctx.media {
        zip.add(&format!("word/media/{name}"), bytes);
    }
    zip.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    struct NoAssets;
    impl Assets for NoAssets {
        fn rendered(&self, _: &JobKind, _: &str) -> Option<Picture> {
            let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            png.extend_from_slice(&40u32.to_be_bytes());
            png.extend_from_slice(&20u32.to_be_bytes());
            Some(Picture { bytes: png, kind: "png", width: 20.0, height: 10.0 })
        }
        fn image(&self, src: &str) -> Option<Picture> {
            (src == "ok.png").then(|| self.rendered(&JobKind::Diagram, "").unwrap())
        }
    }

    /// The XML of one part of a package, read back with a minimal inflater (the test's own).
    fn part(zip: &[u8], name: &str) -> String {
        let mut i = 0;
        while i + 30 < zip.len() && zip[i..i + 4] == [0x50, 0x4b, 3, 4] {
            let comp = u32::from_le_bytes(zip[i + 18..i + 22].try_into().unwrap()) as usize;
            let nlen = u16::from_le_bytes(zip[i + 26..i + 28].try_into().unwrap()) as usize;
            let n = std::str::from_utf8(&zip[i + 30..i + 30 + nlen]).unwrap();
            let data = &zip[i + 30 + nlen..i + 30 + nlen + comp];
            if n == name {
                let mut out = String::new();
                use std::io::Read;
                flate2::read::DeflateDecoder::new(data).read_to_string(&mut out).unwrap();
                return out;
            }
            i += 30 + nlen + comp;
        }
        panic!("no part {name}");
    }

    fn export(md: &str) -> Vec<u8> {
        let mut doc = crate::parse::parse_generation(0, Arc::from(md)).doc;
        doc.strip_sids();
        let opts = Options { title: "T".into(), alert_title: &|k: &str| k.to_uppercase(), page: Page { width: 210.0, height: 297.0, landscape: false, margins: [20.0; 4] }, header: true, footer: true };
        docx(&doc, &NoAssets, &opts)
    }

    #[test]
    fn the_word_equivalents() {
        let z = export("# Title\n\n## Sub\n\nText **b** *i* ~~s~~ <ins>u</ins> H<sub>2</sub> x<sup>2</sup> `c` [link](https://x.example) [up](#title)[^1] $x^2$.\n\n- a\n  - nested\n- [x] done\n\n5. five\n6. six\n\n> quote\n\n| A | B |\n|---|:-:|\n| 1 | 2 |\n\n```rust\nfn x() {}\n```\n\n![alt text](ok.png) ![gone](missing.png)\n\n$$\nE=mc^2\n$$\n\n```mermaid\nflowchart TD\n  A-->B\n```\n\n---\n\n[^1]: The note with [a link](https://n.example).\n");
        let d = part(&z, "word/document.xml");
        for want in [
            "<w:pStyle w:val=\"Heading1\"/>",
            "<w:pStyle w:val=\"Heading2\"/>",
            "<w:b/></w:rPr><w:t xml:space=\"preserve\">b</w:t>",
            "<w:i/>",
            "<w:strike/>",
            "<w:u w:val=\"single\"/>",
            "<w:vertAlign w:val=\"subscript\"/>",
            "<w:vertAlign w:val=\"superscript\"/>",
            "<w:rStyle w:val=\"CodeChar\"/>",
            "<w:hyperlink r:id=",
            "<w:hyperlink w:anchor=\"h_title\"",
            "<w:bookmarkStart w:id=\"1\" w:name=\"h_title\"/>",
            "<w:footnoteReference w:id=\"1\"/>",
            "<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr>",
            "<w:numPr><w:ilvl w:val=\"1\"/><w:numId w:val=\"2\"/></w:numPr>",
            "\u{2611} ",
            "<w:pStyle w:val=\"Quote\"/>",
            "<w:tbl>",
            "<w:tblHeader/>",
            "<w:jc w:val=\"center\"/>",
            "<w:pStyle w:val=\"Code\"/>",
            "descr=\"alt text\"",
            "[gone]",
            "descr=\"E=mc^2\"",
            "descr=\"x^2\"",
            "descr=\"Diagram: flowchart TD",
            "<w:pBdr><w:bottom",
            "<w:pgSz w:w=\"11906\" w:h=\"16838\"/>",
        ] {
            assert!(d.contains(want), "{want} missing in\n{d}");
        }
        let n = part(&z, "word/numbering.xml");
        assert!(n.contains("<w:start w:val=\"5\"/><w:numFmt w:val=\"decimal\"/>"), "{n}");
        assert!(n.contains("<w:numFmt w:val=\"bullet\"/>"));
        let f = part(&z, "word/footnotes.xml");
        assert!(f.contains("<w:footnote w:id=\"1\">") && f.contains("The note with") && f.contains("<w:footnoteRef/>") && f.contains("<w:hyperlink r:id="), "{f}");
        let fr = part(&z, "word/_rels/footnotes.xml.rels");
        assert!(fr.contains("https://n.example"));
        let r = part(&z, "word/_rels/document.xml.rels");
        assert!(r.contains("https://x.example") && r.contains("media/image1.png"));
        assert!(part(&z, "word/styles.xml").contains("w:styleId=\"Heading6\""));
        assert!(part(&z, "docProps/core.xml").contains("<dc:title>T</dc:title>"));
    }

    #[test]
    fn landscape_and_task_lists() {
        let mut doc = crate::parse::parse_generation(0, Arc::from("- [ ] open\n- [x] done\n")).doc;
        doc.strip_sids();
        let opts = Options { title: "T".into(), alert_title: &|k: &str| k.to_string(), page: Page { width: 215.9, height: 279.4, landscape: true, margins: [10.0; 4] }, header: false, footer: false };
        let z = docx(&doc, &NoAssets, &opts);
        let d = part(&z, "word/document.xml");
        assert!(d.contains("w:orient=\"landscape\"") && d.contains("w:w=\"15840\""), "{d}");
        assert!(d.contains("\u{2610} open") || d.contains("\u{2610} </w:t></w:r><w:r><w:t xml:space=\"preserve\">open"), "{d}");
        assert!(part(&z, "word/numbering.xml").contains("<w:numFmt w:val=\"none\"/>"));
    }

    #[test]
    fn link_targets_are_uri_references_and_network_paths_are_not_links() {
        // Review F1: each of these made Word refuse the whole file; F8: network locations.
        let z = export("[my notes](<my notes.md>), [full](https://example.com/100%), [space url](<https://example.com/a b>), [unc](<\\\\\\\\server\\share\\x.md>), [host](//host/x), [ok](docs\\spec.md), [u](caf\u{e9}.md)\n");
        let rels = part(&z, "word/_rels/document.xml.rels");
        let targets = check::external_targets(&rels);
        assert_eq!(targets, vec!["my%20notes.md", "https://example.com/100%25", "https://example.com/a%20b", "docs/spec.md", "caf%C3%A9.md"], "{rels}");
        assert!(targets.iter().all(|t| crate::export::sanitize::is_uri_reference(t)));
        let d = part(&z, "word/document.xml");
        assert!(d.contains(">unc</w:t>") && d.contains(">host</w:t>"), "the text of an unlinked link stays");
    }

    #[test]
    fn paragraph_and_run_properties_are_in_schema_order() {
        // Review F7: a formula in a quote and in a list item gave pStyle, jc, ind.
        let z = export("> $$\n> x\n> $$\n\n- $$\n  y\n  $$\n\n  ---\n\n> - **b** *i* ~~s~~ <ins>u</ins> <sub>2</sub> `c`\n\n| a |\n|:-:|\n| 1 |\n");
        for name in ["word/document.xml", "word/styles.xml", "word/footnotes.xml", "word/header1.xml", "word/footer1.xml"] {
            check::schema_order(&part(&z, name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        }
        assert!(check::schema_order("<w:pPr><w:pStyle w:val=\"Quote\"/><w:jc w:val=\"center\"/><w:ind w:left=\"360\"/></w:pPr>").is_err());
    }

    #[test]
    fn header_footer_numbering_code_blocks_html_blocks_alt_text() {
        let z = export("1. one\n   1. sub\n      1. subsub\n\n```\na\n```\n```\nb\n```\n\n<p>Before <img src=\"ok.png\" alt=\"pic\"> after</p>\n\n```mermaid\nflowchart TD\n  A-->B\n```\n");
        // Page Setup's header and footer (review F11).
        assert!(part(&z, "word/header1.xml").contains(">T</w:t>"));
        let f = part(&z, "word/footer1.xml");
        assert!(f.contains(" PAGE ") && f.contains(" NUMPAGES "), "{f}");
        let d = part(&z, "word/document.xml");
        assert!(d.contains("<w:headerReference w:type=\"default\" r:id=\"rId5\"/><w:footerReference w:type=\"default\" r:id=\"rId6\"/>"));
        assert!(part(&z, "[Content_Types].xml").contains("/word/header1.xml"));
        // Nested ordered lists: decimal, lower-roman, lower-alpha (GitHub).
        let n = part(&z, "word/numbering.xml");
        let first = |id: usize| n.split("<w:abstractNum ").nth(id + 1).unwrap().split("<w:numFmt w:val=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
        assert_eq!((first(0), first(1), first(2)), ("decimal".into(), "lowerRoman".into(), "lowerLetter".into()));
        // Two code blocks in a row stay two blocks.
        let a = d.find(">a</w:t>").unwrap();
        let b = d.find(">b</w:t>").unwrap();
        assert!(d[a..b].contains("w:lineRule=\"exact\""), "{}", &d[a..b]);
        // An HTML block keeps its order: text, picture, text.
        let before = d.find(">Before </w:t>").unwrap();
        let pic = d.find("descr=\"pic\"").unwrap();
        let after = d.find("> after</w:t>").unwrap();
        assert!(before < pic && pic < after);
        // Line breaks in alt text are character references.
        assert!(d.contains("descr=\"Diagram: flowchart TD&#10;  A--&gt;B\""), "{d}");
    }
}

/// Checks of a package's XML, for the tests (here and over the corpus).
pub mod check {
    /// Paragraph and run property children in the schema's order (CT_PPrBase, CT_RPr), for the
    /// elements MDEdit writes.
    const PPR: [&str; 12] = ["pStyle", "keepNext", "keepLines", "numPr", "pBdr", "shd", "spacing", "ind", "contextualSpacing", "jc", "outlineLvl", "rPr"];
    const RPR: [&str; 15] = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "strike", "color", "sz", "szCs", "highlight", "u", "shd", "vertAlign", "lang"];

    /// The children of every `w:pPr` and `w:rPr` follow the schema's order.
    pub fn schema_order(xml: &str) -> Result<(), String> {
        for (tag, order) in [("w:pPr", &PPR[..]), ("w:rPr", &RPR[..])] {
            let open = format!("<{tag}>");
            let close = format!("</{tag}>");
            let mut rest = xml;
            while let Some(i) = rest.find(&open) {
                let body = &rest[i + open.len()..];
                let end = body.find(&close).ok_or(format!("unclosed {tag}"))?;
                let inner = &body[..end];
                // Direct children: names of elements at depth 0.
                let mut depth = 0i32;
                let mut last = 0usize;
                let mut k = 0;
                while let Some(j) = inner[k..].find('<') {
                    let at = k + j;
                    let t = &inner[at..];
                    let name: String = t.trim_start_matches(['<', '/']).trim_start_matches("w:").chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
                    let self_closing = t[..t.find('>').unwrap_or(t.len())].ends_with('/');
                    if t.starts_with("</") {
                        depth -= 1;
                    } else {
                        if depth == 0 {
                            let pos = order.iter().position(|o| *o == name).ok_or(format!("{name} is not expected in {tag}"))?;
                            if pos < last {
                                return Err(format!("{name} after {} in {tag}: {inner}", order[last]));
                            }
                            last = pos;
                        }
                        if !self_closing {
                            depth += 1;
                        }
                    }
                    k = at + 1;
                }
                rest = &body[end..];
            }
        }
        Ok(())
    }

    /// The targets of the external relationships of a `.rels` part, as written (XML-unescaped).
    pub fn external_targets(rels: &str) -> Vec<String> {
        rels.split("<Relationship ")
            .filter(|r| r.contains("TargetMode=\"External\""))
            .filter_map(|r| r.split("Target=\"").nth(1).and_then(|t| t.split('"').next()))
            .map(|t| t.replace("&amp;", "&").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">"))
            .collect()
    }
}
