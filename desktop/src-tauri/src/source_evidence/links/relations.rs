//! Navigate only relationships recorded by a supported source. An endpoint is
//! a candidate for a later read, never a citation or semantic recommendation.
use super::*;
use std::collections::BTreeSet;

mod obsidian;
#[cfg(test)]
mod tests;

const BACKLINK_SCAN_PAGE: usize = 48;

struct Edge {
    direction: &'static str,
    relation: &'static str,
    locator: EvidenceLocator,
    page_title: Option<String>,
}

fn note(library: &str, document: &str, page: Option<&str>) -> EvidenceLocator {
    EvidenceLocator::Note {
        library_id: library.to_owned(),
        document_id: document.to_owned(),
        page_id: page.map(str::to_owned),
    }
}

fn row(endpoint: Snapshot, direction: &str, relation: &str, title: Option<String>) -> Value {
    let title = title.unwrap_or_else(|| match &endpoint.locator {
        EvidenceLocator::Note {
            page_id: Some(page),
            document_id,
            ..
        } if page != document_id => "来源页".into(),
        _ => endpoint.title,
    });
    json!({"direction":direction,"relation":relation,"locator":endpoint.locator,
        "version":endpoint.version,"title":title})
}

impl EvidenceReader {
    pub(crate) fn links_tool() -> Value {
        json!({"name":"hub_links","description":"从一个已知对象查明确记录的关系。Obsidian 可沿库内笔记链接查去向或反向引用，Craft 可查直接父子页，任务可查来源笔记。默认双向。每页最多扫描 48 篇反向引用候选，空页也可能有 nextCursor。返回的对象可以继续 hub_read；不根据相似词推测关系。","inputSchema":{
            "type":"object","additionalProperties":false,"required":["locator"],"properties":{
                "locator":identity_schemas().0,"direction":{"type":"string","enum":["outgoing","incoming","both"]},
                "limit":{"type":"integer","minimum":1,"maximum":50},"cursor":{"type":"string","minLength":1,"maxLength":96}
            }},"annotations":{"title":"查资料之间的联系","readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}})
    }

    pub(crate) fn links(&self, args: &Value) -> Result<Value, String> {
        crate::model_runtime::validate_capability_arguments(
            args,
            &Self::links_tool()["inputSchema"],
        )?;
        let locator: EvidenceLocator =
            serde_json::from_value(args["locator"].clone()).map_err(|e| e.to_string())?;
        let direction = args["direction"].as_str().unwrap_or("both");
        let limit = args["limit"].as_u64().unwrap_or(12) as usize;
        self.in_snapshot(|c, libraries| {
            let anchor = self.snapshot(c, libraries, &locator)?;
            let mut edges = Vec::new();
            let mut backlog = Vec::new();
            let coverage = match &locator {
                EvidenceLocator::Note {library_id,document_id,..} if anchor.facts["provider"] == "obsidian" => {
                    if direction != "incoming" {
                        for target in obsidian::targets(self, c, library_id, &anchor.path, &anchor.body)? {
                            let target = note(library_id, &target, None);
                            if target != locator && self.scope.permits_note(&target) {
                                edges.push(Edge {direction:"outgoing",relation:"noteLink",locator:target,page_title:None});
                            }
                        }
                    }
                    if direction != "outgoing" {
                        backlog = obsidian::backlink_inventory(self,c,library_id,document_id)?;
                    }
                    Some("同一 Obsidian 库内可唯一定位的笔记链接，含 Markdown 链接和双链。")
                }
                EvidenceLocator::Note {library_id,document_id,page_id} if anchor.facts["provider"] == "craft" => {
                    let body = document_record(c,library_id,document_id)?.body(&self.root)?;
                    let pages = content::craft_page_nodes(&craft_text::project(&body).0,document_id)?;
                    let current = page_id.as_deref().unwrap_or(document_id);
                    for page in &pages {
                        self.checkpoint()?;
                        let (way,other) = if current == page.parent_id && direction != "incoming" {
                            ("outgoing", page.id.as_str())
                        } else if current == page.id && direction != "outgoing" {
                            ("incoming", page.parent_id.as_str())
                        } else { continue };
                        let target = self.page_locator(library_id,document_id,other);
                        if self.scope.permits_note(&target) {
                            let title = if way == "outgoing" {Some(page.title.clone())}
                                else {pages.iter().find(|p|p.id==other).map(|p|p.title.clone())};
                            edges.push(Edge {direction:way,relation:"containsPage",locator:target,page_title:title});
                        }
                    }
                    Some("当前 Craft 文档原生页面结构中的直接父页与子页。")
                }
                EvidenceLocator::Task {..} => {
                    if direction != "incoming" {
                        for source in anchor.facts["sourceFacts"].as_array().into_iter().flatten() {
                            let Some(target) = self.origin_note(c, source)? else {continue};
                            if self.scope.permits_note(&target) && !edges.iter().any(|e|e.locator==target) {
                                edges.push(Edge {direction:"outgoing",relation:"taskOrigin",locator:target,page_title:None});
                            }
                        }
                    }
                    (direction != "incoming").then_some("已授权任务到其来源笔记的单向归属，涵盖 Craft 原生任务及笔记中的复选框。")
                }
                _ => None,
            };
            let stamp = fingerprint(&json!([locator,anchor.version,direction,self.scope.notes,
                self.scope.library_ids,self.scope.sources,self.scope.reading_item_keys,
                self.scope.attachment_library_ids,edges.iter().map(|e|(&e.locator,e.relation,e.direction)).collect::<Vec<_>>(),backlog]));
            let total_slots = edges.len() + backlog.len();
            let mut offset = match args["cursor"].as_str() {
                None => 0,
                Some(cursor) => cursor.split_once('.').filter(|(_,hash)| *hash==stamp)
                    .and_then(|(offset,_)| offset.parse::<usize>().ok())
                    .filter(|offset|*offset<=total_slots).ok_or("关系范围或来源已改变，请从第一页重新查")?,
            };
            let mut relations = Vec::new();
            let mut scanned = 0;
            while offset < total_slots && relations.len()<limit && scanned<BACKLINK_SCAN_PAGE {
                self.checkpoint()?;
                if let Some(edge) = edges.get(offset) {
                    let endpoint = self.snapshot(c,libraries,&edge.locator)?;
                    relations.push(row(endpoint,edge.direction,edge.relation,edge.page_title.clone()));
                } else if let EvidenceLocator::Note {library_id,document_id,..} = &locator {
                    let (id,_) = &backlog[offset-edges.len()];
                    let endpoint = self.snapshot(c,libraries,&note(library_id,id,None))?;
                    scanned += 1;
                    if obsidian::targets(self,c,library_id,&endpoint.path,&endpoint.body)?.contains(document_id) {
                        relations.push(row(endpoint,"incoming","noteLink",None));
                    }
                }
                offset += 1;
            }
            let next = (offset<total_slots).then(||format!("{offset}.{stamp}"));
            Ok(json!({"anchor":{"locator":locator,"version":anchor.version},"relations":relations,
                "nextCursor":next,"bodyRead":false,"coverage":{"available":coverage.is_some(),"supported":coverage.unwrap_or("当前来源和方向没有可检索的关系类型。"),"finished":next.is_none(),
                "scope":"仅限当前授权的本地记录，未覆盖其他链接类型、外部网页或语义相似关系。"}}))
        })
    }

    fn page_locator(&self, library: &str, document: &str, page: &str) -> EvidenceLocator {
        let root = note(library, document, None);
        if page == document && self.scope.permits_note(&root) {
            root
        } else {
            note(library, document, Some(page))
        }
    }

    fn origin_note(
        &self,
        c: &Connection,
        source: &Value,
    ) -> Result<Option<EvidenceLocator>, String> {
        let (Some(library), Some(doc), Some(id)) = (
            source["libraryId"].as_str(),
            source["documentId"].as_str(),
            source["sourceId"].as_str(),
        ) else {
            return Ok(None);
        };
        let target = match source["provider"].as_str() {
            Some("obsidian" | "feishu")
                if id.rsplit_once(":line:").is_some_and(|(d, _)| d == doc) =>
            {
                note(library, doc, None)
            }
            Some("craft") => {
                if let Some(page) = id.strip_prefix(CRAFT_PROJECT_SOURCE_PREFIX) {
                    self.page_locator(library, doc, page)
                } else {
                    let page:Option<String> = c.query_row("SELECT parent_page_id FROM craft_task_blocks WHERE space_id=?1 AND document_id=?2 AND block_id=?3",params![library,doc,id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
                    let Some(page) = page else { return Ok(None) };
                    self.page_locator(library, doc, if page.is_empty() { doc } else { &page })
                }
            }
            _ => return Ok(None),
        };
        Ok(Some(target))
    }
}
