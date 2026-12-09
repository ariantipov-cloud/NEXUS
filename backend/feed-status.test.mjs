import test from 'node:test';
import assert from 'node:assert/strict';
import {formatFeedStatus} from './public/feed-status.mjs';

test('old feed is labeled as saved when the latest completed Worker accepted no candidates',()=>{
 const text=formatFeedStatus({items:Array.from({length:7},()=>({})),opportunities:Array.from({length:10},()=>({})),latestWorkerRun:{status:'success',finishedAt:'2026-12-09T15:06:46.000Z',acceptedByAI:0}},{timeZone:'UTC'});
 assert.match(text,/сохранённой ленте: 7 находок, 10 возможностей/);
 assert.match(text,/09\.12\.2026, 15:06/);
 assert.match(text,/Новых подтверждённых находок нет/);
 assert.match(text,/сохранённые карточки остаются видимыми/);
});

test('feed status reports judge accepts without calling them newly persisted cards',()=>{
 const text=formatFeedStatus({items:[],opportunities:[],latestWorkerRun:{status:'success',finishedAt:'2026-12-09T15:06:46.000Z',acceptedByAI:2}},{timeZone:'UTC'});
 assert.match(text,/AI-судья принял кандидатов: 2/);
 assert.match(text,/сохранённые карточки остаются видимыми/);
});

test('feed status does not invent a Worker result when no completed run is available',()=>{
 const text=formatFeedStatus({items:[{}],opportunities:[]});
 assert.match(text,/Нет сведений о завершённом Worker-запуске/);
 assert.doesNotMatch(text,/подтверждённых находок нет/);
});
