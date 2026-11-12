//! Minimal pulldown-cmark -> ProseMirror JSON converter for the prototype schema.
//! Not the real converter (no slices, no hints); it produces the same *shape* of payload
//! (one JSON tree with a `sid` per block) so that transfer, JSON.parse and Node.fromJSON
//! costs are realistic.

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde_json::{json, Map, Value};

struct Frame {
    node: Map<String, Value>,
    content: Vec<Value>,
    /// true for a paragraph opened implicitly inside a tight list item
    implicit: bool,
}

fn frame(ty: &str, attrs: Option<Value>) -> Frame {
    let mut node = Map::new();
    node.insert("type".into(), Value::String(ty.into()));
    if let Some(a) = attrs {
        node.insert("attrs".into(), a);
    }
    Frame { node, content: Vec::new(), implicit: false }
}

pub struct Converted {
    pub doc: Value,
    pub blocks: usize,
}

pub fn to_pm_json(src: &str) -> Converted {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_STRIKETHROUGH);
    opts.insert(Options::ENABLE_TASKLISTS);
    let parser = Parser::new_ext(src, opts);

    let mut stack: Vec<Frame> = vec![frame("doc", None)];
    let mut marks: Vec<Value> = Vec::new();
    let mut sid: u64 = 0;
    let mut in_table_head = false;
    let mut image: Option<(String, String, String)> = None; // src, title, alt text so far
    let mut blocks = 0usize;

    let mut next_sid = || {
        sid += 1;
        sid
    };

    fn close(stack: &mut Vec<Frame>) {
        let f = stack.pop().expect("stack");
        let mut node = f.node;
        if !f.content.is_empty() {
            node.insert("content".into(), Value::Array(f.content));
        }
        stack.last_mut().expect("parent").content.push(Value::Object(node));
    }

    // Inline content arriving directly inside a list item (tight list) needs a paragraph.
    fn ensure_inline_parent(stack: &mut Vec<Frame>, sid: u64) -> bool {
        let top = stack.last().unwrap().node.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if top == "list_item" || top == "blockquote" || top == "doc" {
            let mut f = frame("paragraph", Some(json!({ "sid": sid })));
            f.implicit = true;
            stack.push(f);
            return true;
        }
        false
    }
    fn close_implicit(stack: &mut Vec<Frame>) {
        if stack.last().map(|f| f.implicit).unwrap_or(false) {
            close(stack);
        }
    }

    let push_inline = |stack: &mut Vec<Frame>, v: Value, sid: &mut dyn FnMut() -> u64| {
        if ensure_inline_parent(stack, 0) {
            let s = sid();
            stack.last_mut().unwrap().node.insert("attrs".into(), json!({ "sid": s }));
        }
        stack.last_mut().unwrap().content.push(v);
    };

    for ev in parser {
        match ev {
            Event::Start(tag) => {
                if !matches!(
                    tag,
                    Tag::Emphasis | Tag::Strong | Tag::Strikethrough | Tag::Link { .. } | Tag::Image { .. }
                ) {
                    close_implicit(&mut stack);
                }
                match tag {
                    Tag::Paragraph => {
                        blocks += 1;
                        stack.push(frame("paragraph", Some(json!({ "sid": next_sid() }))))
                    }
                    Tag::Heading { level, .. } => {
                        blocks += 1;
                        stack.push(frame("heading", Some(json!({ "level": level as u8, "sid": next_sid() }))))
                    }
                    Tag::BlockQuote(_) => {
                        blocks += 1;
                        stack.push(frame("blockquote", Some(json!({ "sid": next_sid() }))))
                    }
                    Tag::CodeBlock(kind) => {
                        blocks += 1;
                        let info = match kind {
                            CodeBlockKind::Fenced(i) => i.to_string(),
                            CodeBlockKind::Indented => String::new(),
                        };
                        stack.push(frame("code_block", Some(json!({ "info": info, "sid": next_sid() }))))
                    }
                    Tag::List(None) => {
                        blocks += 1;
                        stack.push(frame("bullet_list", Some(json!({ "sid": next_sid() }))))
                    }
                    Tag::List(Some(start)) => {
                        blocks += 1;
                        stack.push(frame("ordered_list", Some(json!({ "order": start, "sid": next_sid() }))))
                    }
                    Tag::Item => {
                        blocks += 1;
                        stack.push(frame("list_item", Some(json!({ "checked": null, "sid": next_sid() }))))
                    }
                    Tag::Table(_) => {
                        blocks += 1;
                        stack.push(frame("table", Some(json!({ "sid": next_sid() }))))
                    }
                    Tag::TableHead => {
                        in_table_head = true;
                        stack.push(frame("table_row", None))
                    }
                    Tag::TableRow => stack.push(frame("table_row", None)),
                    Tag::TableCell => {
                        stack.push(frame(if in_table_head { "table_header" } else { "table_cell" }, None))
                    }
                    Tag::Emphasis => marks.push(json!({ "type": "em" })),
                    Tag::Strong => marks.push(json!({ "type": "strong" })),
                    Tag::Strikethrough => marks.push(json!({ "type": "strike" })),
                    Tag::Link { dest_url, title, .. } => {
                        marks.push(json!({ "type": "link", "attrs": { "href": dest_url.to_string(), "title": title.to_string() } }))
                    }
                    Tag::Image { dest_url, title, .. } => {
                        image = Some((dest_url.to_string(), title.to_string(), String::new()))
                    }
                    Tag::HtmlBlock => {
                        blocks += 1;
                        stack.push(frame("paragraph", Some(json!({ "sid": next_sid() }))))
                    }
                    _ => {}
                }
            }
            Event::End(end) => match end {
                TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough | TagEnd::Link => {
                    marks.pop();
                }
                TagEnd::Image => {
                    if let Some((src, title, alt)) = image.take() {
                        let v = json!({ "type": "image", "attrs": { "src": src, "title": title, "alt": alt } });
                        push_inline(&mut stack, v, &mut next_sid);
                    }
                }
                TagEnd::TableHead => {
                    in_table_head = false;
                    close(&mut stack);
                }
                TagEnd::Item | TagEnd::BlockQuote(_) => {
                    close_implicit(&mut stack);
                    // a list item must start with a paragraph
                    let f = stack.last_mut().unwrap();
                    let is_item = f.node.get("type").and_then(|t| t.as_str()) == Some("list_item");
                    if is_item
                        && f.content.first().and_then(|c| c.get("type")).and_then(|t| t.as_str()) != Some("paragraph")
                    {
                        f.content.insert(0, json!({ "type": "paragraph", "attrs": { "sid": 0 } }));
                    }
                    if !is_item && f.content.is_empty() {
                        f.content.push(json!({ "type": "paragraph", "attrs": { "sid": 0 } }));
                    }
                    close(&mut stack);
                }
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::CodeBlock
                | TagEnd::List(_)
                | TagEnd::Table
                | TagEnd::TableRow
                | TagEnd::TableCell
                | TagEnd::HtmlBlock => {
                    close_implicit(&mut stack);
                    if matches!(end, TagEnd::CodeBlock) {
                        // drop the trailing newline of the code text
                        let f = stack.last_mut().unwrap();
                        if let Some(Value::Object(t)) = f.content.last_mut() {
                            if let Some(Value::String(s)) = t.get_mut("text") {
                                if s.ends_with('\n') {
                                    s.pop();
                                }
                            }
                            if t.get("text").and_then(|s| s.as_str()) == Some("") {
                                f.content.pop();
                            }
                        }
                    }
                    close(&mut stack);
                }
                _ => {}
            },
            Event::Text(t) | Event::Code(t) if image.is_some() => {
                image.as_mut().unwrap().2.push_str(&t);
            }
            Event::Text(t) => {
                if t.is_empty() {
                    continue;
                }
                let mut v = json!({ "type": "text", "text": t.to_string() });
                if !marks.is_empty() {
                    v["marks"] = Value::Array(marks.clone());
                }
                push_inline(&mut stack, v, &mut next_sid);
            }
            Event::Code(t) => {
                let mut m = marks.clone();
                m.push(json!({ "type": "code" }));
                let v = json!({ "type": "text", "text": t.to_string(), "marks": m });
                push_inline(&mut stack, v, &mut next_sid);
            }
            Event::Html(h) | Event::InlineHtml(h) => {
                // crude: <img src="..."> becomes an image node; anything else stays visible text
                let s = h.to_string();
                if let Some(src) = s.find("<img").and_then(|_| attr(&s, "src")) {
                    let alt = attr(&s, "alt").unwrap_or_default();
                    let v = json!({ "type": "image", "attrs": { "src": src, "title": "", "alt": alt } });
                    push_inline(&mut stack, v, &mut next_sid);
                } else {
                    let s = s.trim_end_matches('\n').to_string();
                    if !s.is_empty() {
                        push_inline(&mut stack, json!({ "type": "text", "text": s }), &mut next_sid);
                    }
                }
            }
            Event::SoftBreak => {
                if let Some(img) = image.as_mut() {
                    img.2.push(' ');
                } else {
                    push_inline(&mut stack, json!({ "type": "softbreak" }), &mut next_sid);
                }
            }
            Event::HardBreak => push_inline(&mut stack, json!({ "type": "hard_break" }), &mut next_sid),
            Event::Rule => {
                close_implicit(&mut stack);
                blocks += 1;
                stack
                    .last_mut()
                    .unwrap()
                    .content
                    .push(json!({ "type": "horizontal_rule", "attrs": { "sid": next_sid() } }));
            }
            Event::TaskListMarker(checked) => {
                let f = stack.last_mut().unwrap();
                if let Some(Value::Object(a)) = f.node.get_mut("attrs") {
                    a.insert("checked".into(), Value::Bool(checked));
                }
            }
            _ => {}
        }
    }
    close_implicit(&mut stack);
    while stack.len() > 1 {
        close(&mut stack);
    }
    let mut root = stack.pop().unwrap();
    if root.content.is_empty() {
        root.content.push(json!({ "type": "paragraph", "attrs": { "sid": 0 } }));
    }
    root.node.insert("content".into(), Value::Array(root.content));
    Converted { doc: Value::Object(root.node), blocks }
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let key = format!("{name}=\"");
    let i = tag.find(&key)? + key.len();
    let j = tag[i..].find('"')? + i;
    Some(tag[i..j].to_string())
}
