const matte = 128;
const mattePixel = Buffer.from([matte, matte, matte, 255]);

// This bitmap is a copy for the reference request. Electron supplies premultiplied
// colour channels, so the foreground already includes its alpha contribution.
function flattenBitmap(bitmap) {
 for(let i=3;i<bitmap.length;i+=4){
  const alpha=bitmap[i];
  if(alpha===255)continue;
  const background=Math.round(matte*(255-alpha)/255);
  for(let c=i-3;c<i;c++)bitmap[c]=alpha===0?matte:bitmap[c]+background;
  bitmap[i]=255;
 }
}

function prepareReference(dataUrl,nativeImage){
 const match=/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl||'');
 if(!match)throw Error('角色参考图格式无效');
 const image=nativeImage.createFromBuffer(Buffer.from(match[1],'base64'));
 if(image.isEmpty())throw Error('角色参考图无法解码，请重新导入');
 const {width,height}=image.getSize(),sizes=[[1024,1536],[1472,1472],[1536,1024]];
 const [cw,ch]=sizes.sort((a,b)=>Math.abs(a[0]/a[1]-width/height)-Math.abs(b[0]/b[1]-width/height))[0];
 const scale=Math.min(cw/width,ch/height),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
 const source=image.resize({width:w,height:h,quality:'best'}).toBitmap();
 flattenBitmap(source);
 let canvas=source;
 if(w!==cw||h!==ch){
  canvas=Buffer.alloc(cw*ch*4,mattePixel);
  const x=Math.floor((cw-w)/2),y=Math.floor((ch-h)/2);
  for(let row=0;row<h;row++)source.copy(canvas,((y+row)*cw+x)*4,row*w*4,(row+1)*w*4);
 }
 const output=nativeImage.createFromBitmap(canvas,{width:cw,height:ch});
 return 'data:image/png;base64,'+output.toPNG().toString('base64');
}
module.exports={prepareReference};
