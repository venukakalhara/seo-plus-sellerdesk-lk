import {db} from './lib';
export const logoBucket='business-logos';
export async function logoData(path:string):Promise<string>{
 const {data,error}=await db!.storage.from(logoBucket).download(path);if(error)throw error;
 if(data.size>2097152||data.type!=='image/png')throw new Error('Stored logo must be a PNG under 2 MB.');
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Could not read logo.'));reader.readAsDataURL(data);});
}
export async function prepareLogo(file:File):Promise<Blob>{
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2097152)throw new Error('Choose a PNG, JPEG or WebP image no larger than 2 MB.');
 const bitmap=await createImageBitmap(file);
 try{
 if(bitmap.width>4096||bitmap.height>4096||bitmap.width<1||bitmap.height<1)throw new Error('Logo dimensions must be between 1 and 4096 pixels.');
 const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const context=canvas.getContext('2d');if(!context)throw new Error('Image processing is unavailable in this browser.');context.drawImage(bitmap,0,0,canvas.width,canvas.height);
 const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Could not prepare logo.')),'image/png'));
 if(blob.size>2097152)throw new Error('Prepared logo exceeds 2 MB. Please choose a simpler image.');return blob;
 }finally{bitmap.close();}
}
export async function uploadLogo(path:string,blob:Blob){
 const {error}=await db!.storage.from(logoBucket).upload(path,blob,{contentType:'image/png',upsert:false});
 if(!error)return;
 // A lost upload response may leave the immutable file already present. Verify bytes before retrying the save.
 const previous=await db!.storage.from(logoBucket).download(path);
 if(previous.error||!previous.data||previous.data.size!==blob.size)throw error;
 const [a,b]=await Promise.all([previous.data.arrayBuffer(),blob.arrayBuffer()]);const first=new Uint8Array(a),second=new Uint8Array(b);
 if(first.some((v,i)=>v!==second[i]))throw error;
}
