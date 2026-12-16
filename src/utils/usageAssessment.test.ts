import test from 'node:test';
import assert from 'node:assert/strict';
import {usageAssessment,type UsageDay} from './usageAssessment';
function data():UsageDay[]{
 return Array.from({length:31},(_,i)=>({
  day:'2026-12-'+String(31-i).padStart(2,'0'),estimate:100,reads:98,started:null,readReady:true,writeReady:true,
  sources:{bootstrap:60,events:38,empty:2,head:0,settings:0,other:0,manifest:0,requests:5,bytes:1024},
  created:1,updated:2,writes:3,deleted:1,
  entities:{invoices:{created:1,updated:1,deleted:0},parties:{created:0,updated:1,deleted:1}}
 }));
}
test('weekly and monthly slices exclude today and compare individual daily peaks',()=>{
 const days=data();
 days[0].estimate=80000;
 days[8].estimate=51000;
 const week=usageAssessment(days,7);
 assert.equal(week.status,'safe');
 assert.equal(week.stats[0].average,100);
 assert.equal(week.stats[0].total,700);
 const month=usageAssessment(days,30);
 assert.equal(month.status,'over');
 assert.equal(month.stats[0].max,51000);
 assert.equal(month.stats[0].date,days[8].day);
 assert.equal(month.stats[0].exceeded,1);
 assert.equal(month.stats[0].average,(51000+2900)/30);
 assert.equal(usageAssessment(days,1).status,'over');
});
test('exact reserve, warning, quota and excess are distinct and ranked by relative pressure',()=>{
 const days=data();
 Object.assign(days[1],{estimate:35000,writes:14000,deleted:14000});
 assert.equal(usageAssessment(days,1,1).status,'safe');
 days[1].writes++;
 const week=usageAssessment(days,7);
 assert.equal(week.status,'warning');
 assert.equal(week.pressure?.key,'writes');
 assert.equal(week.stats[1].unsafe,1);
 days[1].deleted=20000;
 assert.equal(usageAssessment(days,7).status,'limit');
 days[1].deleted++;
 assert.equal(usageAssessment(days,7).status,'over');
});
test('no false safe status or zero-filled averages for missing and partial readings',()=>{
 const days=data();
 days[1].estimate=null;
 days[2].readReady=false;
 days[2].estimate=1200;
 days[3].writeReady=false;
 const week=usageAssessment(days,7);
 assert.equal(week.status,'partial');
 assert.equal(week.stats[0].samples,5);
 assert.equal(week.stats[1].samples,6);
 assert.equal(week.stats[0].average,100);
 assert.equal(week.stats[0].max,1200);
 days[2].estimate=55000;
 assert.equal(usageAssessment(days,7).status,'over');
 for(const d of days)d.estimate=null;
 assert.equal(usageAssessment(days,30).stats[0].average,null);
 assert.equal(usageAssessment(days,30).stats[0].max,null);
});
test('read sources, entity writes and deletes aggregate separately',()=>{
 const [reads,writes,deletes]=usageAssessment(data(),7).stats;
 assert.deepEqual(reads.ranking[0],{name:'التحميل الكامل',count:420,share:60});
 assert.equal(reads.ranking[2].count,14);
 assert.equal(writes.ranking[0].name,'invoices');
 assert.equal(writes.ranking[0].count,14);
 assert.equal(deletes.ranking[0].name,'parties');
 assert.equal(deletes.ranking[0].count,7);
});
