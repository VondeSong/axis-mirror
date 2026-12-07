"use client";
import {useState,type Dispatch,type SetStateAction} from 'react';
import {cloudAttachments,uploadAttachments,attachmentSamples,attachmentNames,modules,moduleNames,quickSupported,type CloudState} from './cloud-demo';
import {CraftReadingExport} from './CraftReadingExport';
type Props={s:CloudState;set:Dispatch<SetStateAction<CloudState>>;notice:(text:string)=>void;locked:boolean};
export function AttachmentDetails({s,set,notice,locked}:Props){
 const allowed=s.connected&&s.enabled&&s.online&&s.credential&&s.error!=='auth';
 return <details className="cs-details"><summary>附件详情与离线检查</summary><p>每个模块提供四种示例附件。未选择自动下载或超过大小上限，仍可在这里手动下载；打开本区不会触发下载。</p>{modules.map(id=>{
   const enabled=s.modules[id]&&(id!=='quick'||quickSupported(s)),cloud=id==='flashcards'?s.flashCloud:id==='reading'?s.cloudMedia:s.quickCloud;
   return <section className="cs-sample-group" key={id}><h3>{moduleNames[id]}</h3>{attachmentSamples[id].map(file=>{
     const cloud=cloudAttachments(s,id).includes(file.type),local=s.downloaded[id].includes(file.type),p=s.attachments[id];
     const status=local?'本机已下载':!p[file.type]?'未开启自动下载':file.mb>p.maxMb?'超过自动下载上限':'等待自动下载';
     return <div className="cs-attachment-row" key={file.type}><div><strong>{file.name}</strong><p>{attachmentNames[file.type]} · {file.mb} MB · {!enabled?'模块未开启':cloud?'云副本可用':'云副本未完成'}</p><small>{status}</small></div><button className="cs-secondary" disabled={locked||!allowed||!enabled||!cloud||local} onClick={()=>{set(p=>({...p,downloaded:{...p.downloaded,[id]:[...new Set([...p.downloaded[id],file.type])]}}));notice(`${file.name}（${file.mb} MB）下载演示完成，自动下载偏好和其他文件保留。`);}} aria-label={`下载${moduleNames[id]}${file.name}（${file.mb} MB）`}>{local?'已下载':'下载'}{!local&&` · ${file.mb} MB`}</button></div>;
   })}{id!=='quick'&&<button className="cs-link" disabled={locked||!allowed||!enabled||!cloud&&(id==='reading'?!s.media:!s.uploadFlash)} onClick={()=>{set(p=>({...uploadAttachments(p,id),error:id==='reading'&&p.error==='media'?false:p.error}));notice(`仅核验${moduleNames[id]}示例云副本，未运行其他模块。`);}}>核验{moduleNames[id]}云副本</button>}</section>;
 })}<button className="cs-secondary" onClick={()=>notice(s.modules.reading&&s.downloaded.reading.length===4?'本文离线检查：示例正文与四个登记附件可用；不含原网页与链接页面。':`本文离线检查：示例正文可用，本机附件 ${s.downloaded.reading.length}/4；未下载的附件不影响正文阅读。`)}>检查示例文章离线范围</button><p>手动下载会使用当前网络，并受实际文件支持及存储限制。这里仅演示目标体验，不传输真实附件。</p></details>;
}
export function CacheDetails({s,set,notice,locked}:Props){
 const [preview,show]=useState(false);
 const removableMb=Math.max(0,s.cacheUsed-s.pinnedMb);
 const unpin=(key:'pinA'|'pinB')=>{show(false);set(p=>({...p,[key]:false,pinnedMb:Math.max(0,p.pinnedMb-16)}));};
 return <><p>当前页面管理阅读附件缓存，不代表整个 Hub 数据目录。</p><label className="cs-setting"><span><strong>阅读附件缓存上限（MB）</strong><small>达到上限后停止新下载，已有文件保留。</small></span><input type="number" min={100} max={10240} aria-label="本机缓存上限" value={s.cacheMb} disabled={locked} onChange={e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=100&&n<=10240)set({...s,cacheMb:n});}}/></label><p>示例占用 {s.cacheUsed} MB · 固定离线 {s.pinnedMb} MB。</p><details className="cs-details"><summary>固定离线附件</summary>{([['pinA','接线手册.pdf'],['pinB','装配参考.pdf']] as const).map(([key,name])=><div className="cs-device" key={key}><div><strong>{name}</strong><small>16 MB · {s[key]?'固定离线':'已取消保留，缓存仍在'}</small></div><button className="cs-secondary" disabled={locked||!s[key]} onClick={()=>unpin(key)}>取消保留 {name}</button></div>)}<p>待上传原件、未登记文件与临时文件不在清理范围，不能按总占用量直接删除。</p></details><button className="cs-secondary" disabled={locked} aria-expanded={preview} onClick={()=>show(true)}>预览清理</button>{preview&&<div className="cs-restore-preview"><strong>可清理 {removableMb} MB · 固定离线 {s.pinnedMb} MB</strong><p>仅影响本设备。固定离线附件、正文、原件及云端副本均保留。</p><button className="cs-primary cs-confirm-action" disabled={locked||!removableMb} onClick={()=>{set({...s,cacheUsed:s.pinnedMb,downloaded:{...s.downloaded,reading:[]}});show(false);notice('示例缓存已清理，原件、固定离线与云端副本保留。');}}>清理示例缓存</button><button className="cs-link" onClick={()=>show(false)}>取消</button></div>}</>;
}
export function BackupDetails({s,set,notice,locked}:Props){
 const [kind,select]=useState('Hub 数据备份'),[preview,show]=useState(false),[checked,check]=useState(false);
 return <><p>以下操作仅更新浏览器演示记录，不生成、读取或恢复真实备份。云同步完成不等于文件备份完成。</p><label className="cs-setting"><span><strong>自动文件备份</strong><small>需要 Hub 运行；Craft 原件计划单独管理。</small></span><input type="checkbox" role="switch" aria-label="自动文件备份" checked={s.backupAuto} onChange={()=>set({...s,backupAuto:!s.backupAuto})}/></label><label className="cs-setting"><span><strong>示例备份目录</strong></span><input aria-label="示例备份目录" maxLength={120} value={s.backupFolder} onChange={e=>set({...s,backupFolder:e.target.value})}/></label><div className="cs-limits">{([['backupHours','备份间隔（小时）',1,720],['backupKeep','保留最近（份）',1,100]] as const).map(([key,label,min,max])=><label key={key}>{label}<input type="number" aria-label={label} min={min} max={max} value={s[key]} onChange={e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=min&&n<=max)set({...s,[key]:n});}}/></label>)}</div><label className="cs-setting"><span><strong>备份类型</strong></span><select aria-label="备份类型" value={kind} onChange={e=>{select(e.target.value);show(false);check(false);}}>{['Hub 数据备份','闪卡文件备份','Craft 原件备份'].map(name=><option key={name}>{name}</option>)}</select></label><p>{kind==='闪卡文件备份'?'包含卡片、完整复习事实与算法参数；恢复采用合并规则。':kind==='Craft 原件备份'?'只使用完整且校验通过的恢复点，可生成 Obsidian 库；不代表恢复外部网页内容。':'Hub 数据备份不等于所有外部来源原库；恢复前检查范围，选择独立位置。'}</p>{kind==='Craft 原件备份'&&<><label className="cs-setting"><span><strong>Craft 原件备份间隔</strong><small>Hub 运行且来源连接可用时执行。</small></span><select aria-label="Craft 原件备份间隔" value={s.craftInterval} onChange={e=>set({...s,craftInterval:Number(e.target.value)})}>{[[0,'仅手动'],[60,'每小时'],[360,'每6小时'],[1440,'每天']].map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label><label className="cs-setting"><span><strong>第二份备份位置</strong><small>留空表示未设置。</small></span><input aria-label="第二份备份位置" value={s.craftReplica} maxLength={120} onChange={e=>set({...s,craftReplica:e.target.value})}/></label></>}<button className="cs-secondary" disabled={locked||!s.backupFolder.trim()} onClick={()=>{set(p=>({...p,backupCount:p.backupCount+1}));notice(`${kind}已生成一条演示恢复点，未写入真实文件。`);}}>生成示例备份</button><details className="cs-details"><summary>备份历史与恢复点</summary><p>{s.backupCount} 条示例记录 · 最新完整恢复点可用。计数仅用于体验，不对应真实归档。</p><button className="cs-secondary" onClick={()=>{show(true);check(false);}}>预览所选类型恢复点</button></details>{preview&&<div className="cs-restore-preview"><strong>{kind} · 示例恢复范围</strong><p>先检查完整性与目标位置，不覆盖真实资料。不同备份类型不共享同一恢复规则。</p>{!checked?<button className="cs-secondary" onClick={()=>check(true)}>检查示例恢复点</button>:<button className="cs-secondary" onClick={()=>{show(false);notice(`${kind}恢复流程演示完成，真实数据未改变。`);}}>{kind==='Craft 原件备份'?'生成示例 Obsidian 库':'确认恢复演示'}</button>}</div>}<div style={{marginTop:'24px',paddingTop:'20px',borderTop:'1px solid var(--line)'}}><CraftReadingExport mode="page"/></div></>;
}
export function DeviceDetails({s,set,notice,locked}:Props){
 return <><p>上次活动不等于在线或全部同步完成。</p><button className="cs-secondary" disabled={locked||!s.connected||!s.enabled||!s.online||!s.credential} onClick={()=>{set({...s,deviceSeen:new Date().toLocaleTimeString('zh-CN')});notice('示例设备记录已刷新。');}}>刷新设备记录</button><div className="cs-device"><div><strong>电脑 · 本设备</strong><small>{s.deviceConfirmed?'已确认恢复范围；不代表后续全部更新已同步':'尚无本轮恢复确认'}</small></div></div><div className="cs-device"><div><strong>手机 · Android（示例）</strong><small>{s.retired?'已标记停用':`上次已知活动：${s.deviceSeen} · 长期离线示例，使用前需重新核对`}</small></div><button className="cs-secondary" disabled={locked} onClick={()=>set({...s,retired:!s.retired})}>{s.retired?'重新纳入':'标记停用'}</button></div><p>停用只影响设备记录与确认范围，不撤销密钥，不删除内容。</p></>;
}
export function MaintenanceDetails(props:Props){
 const {s,set,notice,locked}=props;
 const [showRelease,setShowRelease]=useState(false);
 const resumable=(s.restoreStep>0&&s.restoreStep<3)||(s.historyStep>0&&s.historyStep<3);
 function release(){
   set(p=>({...p,restoreStep:p.restoreStep===3?3:0,historyStep:p.historyStep===3?3:0,repairFailed:false,repairPaused:false}));
   setShowRelease(false);
   notice('已释放示例维护暂存。下次维护须重新预览。');
 }
 return <div className="cs-maintenance">
   <RepairDetails {...props} kind="restore"/>
   <RepairDetails {...props} kind="history"/>
   <div className="cs-device"><div><strong>本机维护暂存</strong><small>{resumable?'有可继续的示例批次':'无维护暂存'}</small></div>
     <button className="cs-secondary" disabled={locked||!resumable} aria-expanded={showRelease} onClick={()=>setShowRelease(v=>!v)}>释放本机维护暂存</button>
   </div>
   {showRelease&&resumable&&<div className="cs-restore-preview" role="group" aria-label="释放暂存确认">
     <p>旧批次将无法续跑。下次维护须重新读取云记录，云端记录、阅读内容与附件保留。</p>
     <div className="cs-actions">
       <button className="cs-secondary" onClick={()=>setShowRelease(false)}>取消</button>
       <button className="cs-primary cs-confirm-action" disabled={locked} onClick={release}>确认释放</button>
     </div>
   </div>}
 </div>;
}

function RepairDetails({s,set,notice,locked,kind}:Props&{kind:'restore'|'history'}){
 const restore=kind==='restore';
 const key=restore?'restoreStep':'historyStep';
 const step=s[key],allowed=!locked&&s.connected&&s.online&&s.enabled&&s.credential&&s.error!=='auth';
 const [expanded,expand]=useState(step>0&&step<3),[agreed,agree]=useState(false);
 function open(){
   if(!step||step===3)set(p=>({...p,[key]:1,repairPaused:false,repairFailed:false}));
   expand(true);
   agree(false);
 }
 function advance(){
   if(s.repairFailed){set(p=>({...p,repairFailed:false}));return;}
   if(step===1){set(p=>({...p,[key]:2}));return;}
   set(p=>({...p,[key]:3,deviceConfirmed:restore||p.deviceConfirmed,historyClean:!restore||p.historyClean}));
   notice(restore?'恢复演示完成，已确认本设备。':'已清理被检查点覆盖的示例旧记录。');
 }
 return <>
   <div className="cs-device"><div><strong>{restore?'从云端补回同步记录':'整理云端历史'}</strong>
     <small>{restore?'合并到本机，保留尚未同步的修改。':'仅清理已被检查点覆盖的旧记录。'}</small>
   </div><button className="cs-secondary" disabled={!allowed} aria-expanded={expanded&&step>0} onClick={open}>{restore?'预览恢复范围':'预览历史清理范围'}</button></div>
   {expanded&&step>0&&<div className="cs-restore-preview" role="group" aria-label={restore?'恢复范围':'历史清理范围'}>
     <strong className="cs-maintenance-metric">{step===1?'已读取 16 / 32 项':step===2?'32 项已核验，等待确认':'本轮演示已完成'}</strong>
     <p>{restore?'范围包含闪卡、阅读与附件清单，保留本机未同步修改。':'保留删除记录、复习事实、并发新增对象和附件。'}</p>
     <details><summary>查看分项记录</summary><p className="cs-maintenance-metric">闪卡 8 项 · 阅读 12 项 · 附件清单 12 项</p></details>
     {step<3&&<>
       {(s.repairPaused||s.repairFailed)&&<p role="status">{s.repairPaused?'本轮已暂停，进度保留。':'附件清单读回失败，可以重试。'}</p>}
       {!restore&&step===2&&<label className="cs-check"><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/>已确认设备状态，同意清理检查点已覆盖的历史</label>}
       <div className="cs-actions">
         <button className="cs-secondary" disabled={!allowed} onClick={()=>set(p=>({...p,repairPaused:!p.repairPaused}))}>{s.repairPaused?'继续本轮':'暂停本轮'}</button>
         <button className="cs-secondary" disabled={!allowed} onClick={()=>set(p=>({...p,repairFailed:true}))}>模拟部分失败</button>
         <button className={step===2?'cs-primary cs-confirm-action':'cs-secondary'} disabled={!allowed||s.repairPaused||!restore&&step===2&&!agreed&&!s.repairFailed} onClick={advance}>
           {s.repairFailed?'重试失败部分':step===1?(restore?'检查恢复范围':'准备并核验检查点'):restore?'恢复并确认本设备':'清理已覆盖历史'}
         </button>
       </div>
     </>}
     <button className="cs-link" onClick={()=>{expand(false);agree(false);}}>收起预览</button>
   </div>}
 </>;
}

export function SourceCleanupDetails({s,set,notice,locked}:Props){
 const [review,showReview]=useState(false);
 const canEnable=!locked&&s.connected&&s.enabled&&s.modules.reading&&s.credential&&s.error!=='auth';
 function save(enabled:boolean){
   set(p=>({...p,cleanup:enabled}));
   showReview(false);
   notice(enabled?'已保存演示策略。':'已关闭演示策略，后续归档保留滴答原文。');
 }
 return <div className="cs-maintenance">
   <div className="cs-device"><div><strong>归档后删除滴答原文</strong>
     <small>{s.cleanup?'已开启 · 校验不完整时保留原文':'已关闭 · 原文保留在滴答'}</small>
   </div><button className="cs-secondary" aria-expanded={review} disabled={locked||!s.cleanup&&!canEnable} onClick={()=>s.cleanup?save(false):showReview(true)}>{s.cleanup?'关闭':'设置删除策略'}</button></div>
   {!canEnable&&!s.cleanup&&<p>需连接云空间并启用本设备的阅读云同步。</p>}
   <details><summary>查看删除条件</summary><p>仅处理标有「稍后读」的滴答内容。需核验本机及云端的正文和全部附件、原设备恢复凭证，并在删除前复核滴答内容。任一项无法确认，原文继续保留。</p></details>
   {review&&<div className="cs-restore-preview" role="group" aria-label="开启滴答原文自动删除">
     <p>开启后，通过上述校验的滴答原文将被自动删除。此设置使用演示数据。</p>
     <div className="cs-actions">
       <button className="cs-secondary" onClick={()=>showReview(false)}>取消</button>
       <button className="cs-primary cs-confirm-action" disabled={!canEnable} onClick={()=>save(true)}>开启自动删除</button>
     </div>
   </div>}
 </div>;
}
