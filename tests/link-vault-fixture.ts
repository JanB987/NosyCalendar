import { TFile, type App } from 'obsidian';
// Entirely synthetic public-API fixture; no real vault paths or contents are imported.
export function linkVault(paths: string[]) {
  const normalize=(path:string):string=>{
    const parts:string[]=[];
    for(const part of path.replace(/\\/g,'/').split('/')){if(!part||part==='.')continue;if(part==='..')parts.pop();else parts.push(part);}
    return parts.join('/');
  };
  const files=paths.map(path=>Object.assign(new TFile(),{path,basename:path.split('/').pop()!.replace(/\.md$/i,''),extension:path.split('.').pop()!}));
  const byPath=new Map(files.map(file=>[file.path.toLowerCase(),file]));
  const suffixes=new Map<string,TFile[]>();
  for(const file of [...files].sort((a,b)=>a.path.localeCompare(b.path))){
    const parts=file.path.toLowerCase().split('/');
    for(let i=1;i<parts.length;i++)for(const key of new Set([parts.slice(i).join('/'),parts.slice(i).join('/').replace(/\.md$/i,'')])){
      const entries=suffixes.get(key)??[];entries.push(file);suffixes.set(key,entries);
    }
  }
  const direct=(path:string)=>{const normalized=normalize(path).toLowerCase();return byPath.get(normalized)??byPath.get(normalized+'.md')??null;};
  const resolver=(linkpath:string,sourcePath:string):TFile|null=>{
    if(!linkpath)return direct(sourcePath);
    const folder=sourcePath.slice(0,Math.max(0,sourcePath.lastIndexOf('/')));
    if(linkpath.startsWith('.'))return direct(folder+'/'+linkpath);
    if(linkpath.startsWith('/'))return direct(linkpath.slice(1));
    const local=direct(folder+'/'+linkpath),absolute=direct(linkpath);if(local||absolute)return local??absolute;
    const suffix=normalize(linkpath).toLowerCase();
    return suffixes.get(suffix)?.[0]??null;
  };
  const app={vault:{getFiles:()=>files,getMarkdownFiles:()=>files.filter(f=>f.extension==='md'),getAbstractFileByPath:(path:string)=>direct(path)},
    metadataCache:{getFirstLinkpathDest:resolver,getFileCache:()=>null}} as unknown as App;
  return {app,files,resolver};
}
