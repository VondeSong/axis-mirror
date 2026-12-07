// These are the hypothetical records in the supplied product brief, not personal library data.
const insightLibraryDemo = (() => {
  const eventId = 'demo-library-east-dec05';
  const notice = { id:'A17', lib:'Craft', title:'周末开放调整', quote:'12 月 5 日，小桥图书馆东馆闭馆一天' };
  const plan = { id:'B04', lib:'滴答清单', title:'周六还书计划', quote:'12 月 5 日去小桥图书馆东馆还书' };
  const renewed = { id:'C10', lib:'Obsidian', title:'还书安排更新', quote:'已线上续借，周六不用去了' };
  const scenarios = [
    ['active','同日、同馆，计划仍有效'], ['renewed','已有线上续借记录'],
    ['other','计划在另一分馆'], ['duplicate','同一公告再次同步']
  ];
  function sources(key) {
    if (key === 'other') return [notice,{ ...plan,quote:'12 月 5 日去小桥图书馆西馆还书' }];
    return key === 'renewed' ? [notice,plan,renewed] : [notice,plan];
  }
  const permitted = (r, scope) => (scope?.libs == null && !scope?.notePages?.length && !scope?.readIds?.length) || Boolean(scope?.libs?.includes(r.lib)) || Boolean(scope?.notePages?.some(n => n.documentId === r.id));
  function investigate(key, scope) {
    const records = sources(key).filter(r => permitted(r,scope));
    if (!records.some(r => r.id === notice.id) || !records.some(r => r.id === plan.id))
      return { kind:'incomplete', text:'本次范围缺少公告或还书计划，调查未完成。', records };
    if (records.some(r=>r.id === renewed.id) || key === 'other')
      return { kind:'quiet', text:'已查过，没有值得提醒的新变化。', records };
    const title = '周六去东馆还书可能会扑空';
    const body = '公告与还书计划都指向 12 月 5 日的小桥图书馆东馆。可查记录中未见更晚的变更；如果仍按原计划前往，会遇上闭馆。';
    return { kind:'found',title,body,records };
  }
  const key = 'axis.prototype.insights.library-event.v1';
  function state() {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  }
  let saved = state();
  function persist() { try { localStorage.setItem(key, JSON.stringify(saved)); } catch { showToast('浏览器未允许保存，本页演示仍可继续'); } }
  function makeFinding(result, date) {
    const first = result.records[0];
    return { id:eventId,title:result.title,body:result.body,quote:first.quote,sourceNote:first.title,sourcePath:first.lib,
      lineRange:'演示公告原文',revision:'v1',status:'PENDING',perspective:'DECISION',evidenceState:'VERIFIED',updatedAt:date,
      starred:false,followed:false,excerptLines:[{no:1,text:first.quote,hl:true}],citations:result.records,
      versions:[{rev:'v1',title:result.title,body:result.body,quote:first.quote,date,note:'核对公告与原计划后自动留下'}],
      supplements:[],logs:[{time:date,text:'调查完成，自动记录两个出处'}] };
  }
  function restore(list) {
    if (saved.finding && !list.some(r=>r.id===eventId)) list.push(saved.finding);
  }
  function run(key,scope) {
    const actualKey = !key || key === 'duplicate' ? saved.scenario || 'active' : key;
    const result = investigate(actualKey,scope);
    if (result.kind === 'incomplete') return result;
    const index = insights.findIndex(r=>r.id===eventId);
    let finding = insights[index];
    if (result.kind === 'quiet') {
      // An earlier reminder loses its basis when an explicit later record cancels it.
      if (finding && finding.status !== 'DONE') {
        const date = new Date().toLocaleDateString('sv-SE');
        const rev = 'v' + (Number(finding.revision.slice(1)) + 1);
        finding.title = actualKey === 'renewed' ? '还书已线上续借，周六无需前往' : '计划与闭馆公告指向不同分馆';
        finding.body = actualKey === 'renewed' ? '更晚的安排已取消本次到馆。' : '公告不能证明原计划会受影响。';
        finding.quote = result.records.at(-1).quote; finding.sourceNote = result.records.at(-1).title;
        finding.sourcePath = result.records.at(-1).lib; finding.excerptLines = [{no:1,text:finding.quote,hl:true}];
        finding.status = 'DONE'; finding.revision = rev; finding.citations = result.records; finding.updatedAt = date;
        finding.versions.unshift({rev,title:finding.title,body:finding.body,quote:finding.quote,date,note:'原事项的依据已变化'});
        finding.logs.unshift({time:date,text:'旧提醒已结束'});
      }
    } else if (!finding && saved.dismissed === actualKey) {
      result.kind = 'quiet'; result.text = '这份发现已撤销。';
    } else if (!finding) {
      finding = makeFinding(result,new Date().toLocaleDateString('sv-SE')); insights.unshift(finding);
    } else if (finding.title === result.title) {
      result.kind = 'quiet'; result.text = '相同公告和计划已经核对过。';
    } else {
      // Replaying an older notice cannot reopen a plan that a later record already cancelled.
      result.kind = 'quiet'; result.text = '已有更新的核对记录，本次没有新增发现。';
    }
    saved = {scenario:actualKey,finding,dismissed:saved.dismissed}; persist();
    return result;
  }
  function remove() {
    const index = insights.findIndex(row=>row.id===eventId);
    if (index < 0) return;
    insights.splice(index,1); saved = {scenario:saved.scenario,dismissed:saved.scenario}; persist();
  }
  return { scenarios, restore, run, remove, id:eventId };
})();
