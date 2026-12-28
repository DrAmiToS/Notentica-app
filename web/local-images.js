// Local raster images stay inside note HTML. No server upload or remote URL.
export const MAX_IMAGE_BYTES=8*1024*1024;
const MAX_PIXELS=32_000_000;
function imageType(bytes){
    const ascii=(start,end)=>String.fromCharCode(...bytes.slice(start,end));
    if([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return 'image/png';
    if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
    if(['GIF87a','GIF89a'].includes(ascii(0,6)))return 'image/gif';
    if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')return 'image/webp';
    throw Error('Поддерживаются изображения PNG, JPEG, GIF и WebP.');
}
function dataUrl(file,type){
    return new Promise((resolve,reject)=>{
        const reader=new FileReader();reader.onerror=()=>reject(Error('Не удалось прочитать изображение.'));
        reader.onabort=()=>reject(Error('Чтение изображения отменено.'));
        reader.onload=()=>resolve(reader.result);
        reader.readAsDataURL(new Blob([file],{type}));
    });
}
function dimensions(src){
    return new Promise((resolve,reject)=>{
        const image=new Image(),timer=setTimeout(()=>finish(Error('Не удалось открыть изображение за отведённое время.')),15000);
        function finish(error){clearTimeout(timer);image.onload=image.onerror=null;const size={width:image.naturalWidth,height:image.naturalHeight};image.removeAttribute('src');error?reject(error):resolve(size);}
        image.onerror=()=>finish(Error('Файл повреждён или не является поддерживаемым изображением.'));
        image.onload=()=>{const {naturalWidth:w,naturalHeight:h}=image;finish(!w||!h||w*h>MAX_PIXELS?Error('Изображение слишком большое: максимум 32 мегапикселя.'):null);};
        image.src=src;
    });
}
export async function readLocalImages(files){
    const list=Array.from(files);
    if(!list.length||list.length>8)throw Error('Выберите от одного до восьми изображений.');
    if(list.some(f=>!f.size)||list.reduce((sum,f)=>sum+f.size,0)>MAX_IMAGE_BYTES)throw Error('Изображения для одной вставки должны занимать не более 8 МиБ.');
    const result=[];
    // Decode sequentially; a failed batch never partially changes the note.
    for(const file of list){
        const type=imageType(new Uint8Array(await file.slice(0,12).arrayBuffer()));
        const src=await dataUrl(file,type),size=await dimensions(src);
        result.push({src,...size});
    }
    return result;
}
