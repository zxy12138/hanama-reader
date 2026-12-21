// Move attachments out of the text, never delete gallery assets.
function install(story,job,policy='keep'){
 if(!['keep','gallery'].includes(policy))throw Error('请选择保留旧配图，或将旧配图移回图库');
 let count=0;
 if(policy==='gallery')for(const image of story.images||[])if(!image.pending&&!image.deletedAt){image.pending=true;count++;}
 job.oldImagePolicy=policy;job.detachedImageCount=count;
 story.bookJobs||={};story.bookJobs.draw=job;
 return count;
}
module.exports={install};
