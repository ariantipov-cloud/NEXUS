const runStatusLabels={success:'успешно завершился',partial:'завершился частично',failed:'завершился с ошибкой',disabled:'был отключён'};

export function formatFeedStatus(feed,{locale='ru-RU',timeZone}={}){
 const findings=Array.isArray(feed?.items)?feed.items.length:0;
 const opportunities=Array.isArray(feed?.opportunities)?feed.opportunities.length:0;
 const counts=`В сохранённой ленте: ${findings} находок, ${opportunities} возможностей.`;
 const run=feed?.latestWorkerRun;
 if(!run?.finishedAt)return `${counts} Нет сведений о завершённом Worker-запуске.`;
 const finishedAt=new Date(run.finishedAt);
 const time=Number.isNaN(finishedAt.getTime())?'время неизвестно':new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short',...(timeZone?{timeZone}:{})}).format(finishedAt);
 const status=runStatusLabels[run.status]??'завершился';
 const summary=`Последний Worker-запуск ${status}: ${time}.`;
 const accepted=Number.isSafeInteger(run.acceptedByAI)&&run.acceptedByAI>=0?run.acceptedByAI:null;
 if(accepted===0)return `${counts} ${summary} Новых подтверждённых находок нет; сохранённые карточки остаются видимыми.`;
 if(accepted!==null)return `${counts} ${summary} AI-судья принял кандидатов: ${accepted}; сохранённые карточки остаются видимыми.`;
 return `${counts} ${summary} Число кандидатов, принятых AI-судьёй, недоступно.`;
}
