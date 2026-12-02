import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus, Search, GraduationCap, BriefcaseBusiness } from "lucide-react";
import Topbar from "@/components/layout/Topbar";
import ImageUpload from "@/components/ui/ImageUpload";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/lib/supabase/client";
import { useMyProfile } from "@/hooks/user/useMyProfile";

const CONFIG = {
 education: { title:"Education", table:"education", bucket:"education", icon:GraduationCap, description:"AISHE institutions and higher education providers.", fields:["name","source_id","institution_type","website","established_year","geography_id","is_active"], defaults:{name:"",source_id:"",institution_type:"",website:"",established_year:"",geography_id:"",is_active:true} },
 service: { title:"Service", table:"service", bucket:"service", icon:BriefcaseBusiness, description:"Civil and public service cadres and formal service affiliations.", fields:["name","abbreviation","service_type","parent_service_id","recruitment_authority","recruitment_examination","description","status"], defaults:{name:"",abbreviation:"",service_type:"All India Service",parent_service_id:"",recruitment_authority:"",recruitment_examination:"",description:"",status:"active"} }
};
function Field({label,children}) { return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>; }

export default function ReferenceDirectory({kind}) {
 const cfg=CONFIG[kind], Icon=cfg.icon, qc=useQueryClient(), {data:profile}=useMyProfile();
 const admin=profile?.role==="admin"||profile?.role==="super_admin";
 const [search,setSearch]=useState(""), [page,setPage]=useState(0), [open,setOpen]=useState(false), [record,setRecord]=useState(null), [form,setForm]=useState(cfg.defaults), [saving,setSaving]=useState(false);
 const {data={rows:[],count:0},isLoading,error}=useQuery({queryKey:["reference-directory",kind,search,page],queryFn:async()=>{
  let q=supabase.from(cfg.table).select("*",{count:"exact"}).order("name").range(page*25,page*25+24);
  q=kind==="education"?q.eq("is_active",true):q.neq("status","discontinued");
  const term=search.trim().replace(/[%_,]/g," ");
  if(term) q=q.or((kind==="education"?"name,source_id,institution_type":"name,abbreviation,service_type").split(",").map(f=>f+".ilike.%"+term+"%").join(","));
  const {data,count,error}=await q; if(error)throw error; return {rows:data||[],count:count||0};
 },staleTime:30000});
 const geoIds=[...new Set(data.rows.map(x=>x.geography_id).filter(Boolean))];
 const {data:geos=[]}=useQuery({queryKey:["reference-geos",geoIds],enabled:kind==="education"&&geoIds.length>0,queryFn:async()=>{const {data,error}=await supabase.from("geographies").select("id,name").in("id",geoIds);if(error)throw error;return data||[];}});
 const geoNames=new Map(geos.map(x=>[x.id,x.name]));
 const {data:parents=[]}=useQuery({queryKey:["service-parent-options"],enabled:kind==="service",queryFn:async()=>{const {data,error}=await supabase.from("service").select("id,name").eq("status","active").order("name");if(error)throw error;return data||[];}});
 useEffect(()=>setPage(0),[search]);
 function edit(row){setRecord(row||null);setForm(row?{...cfg.defaults,...row,established_year:row.established_year??"",geography_id:row.geography_id||"",parent_service_id:row.parent_service_id||""}:{...cfg.defaults});setOpen(true);}
 async function save(){
  if(!form.name.trim())return toast.error("Name is required.");
  const payload=Object.fromEntries(cfg.fields.map(f=>{let v=form[f];if(v==="")v=null;if(f==="established_year"&&v!==null)v=Number(v);return [f,v];}));
  try{setSaving(true);const r=record?await supabase.from(cfg.table).update({...payload,updated_at:new Date().toISOString()}).eq("id",record.id).select("*").single():await supabase.from(cfg.table).insert(payload).select("*").single();if(r.error)throw r.error;setRecord(r.data);setForm({...cfg.defaults,...r.data});toast.success("Record saved.");await qc.invalidateQueries({queryKey:["reference-directory",kind]});}catch(e){toast.error(e.message||"Unable to save record.");}finally{setSaving(false);}
 }
 async function imageChanged(url){const {error}=await supabase.from(cfg.table).update({image_url:url,updated_at:new Date().toISOString()}).eq("id",record.id);if(error)throw error;setRecord(x=>({...x,image_url:url}));setForm(x=>({...x,image_url:url}));await qc.invalidateQueries({queryKey:["reference-directory",kind]});}
 return <div className="flex min-h-dvh w-full flex-col">
 <Topbar items={[{label:"Home",href:"/"},{label:cfg.title,href:"/"+kind}]} title={cfg.title} backHref="/" containerClassName="max-w-none"/>
 <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 p-4 sm:p-6">
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><h1 className="text-2xl font-semibold tracking-tight">{cfg.title}</h1><p className="mt-1 text-sm text-muted-foreground">{cfg.description}</p><p className="mt-1 text-xs text-muted-foreground">{data.count.toLocaleString("en-IN")} records</p></div>{admin&&<Button onClick={()=>edit(null)}><Plus className="mr-2 h-4 w-4"/>Add {kind==="education"?"institution":"service"}</Button>}</div>
  <div className="relative max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input className="pl-9" value={search} onChange={e=>setSearch(e.target.value)} placeholder={kind==="education"?"Search institution, AISHE code or type":"Search service, abbreviation or type"}/></div>
  <Card><CardContent className="p-0">{isLoading?<div className="p-10 text-center">Loading…</div>:error?<div className="p-10 text-center text-destructive">Unable to load: {error.message}</div>:!data.rows.length?<div className="p-10 text-center"><Icon className="mx-auto mb-3 h-8 w-8 text-muted-foreground"/>No records found</div>:<div className="overflow-x-auto"><Table>
   <TableHeader><TableRow><TableHead>Logo</TableHead><TableHead>Name</TableHead>{kind==="education"?<><TableHead>AISHE code</TableHead><TableHead>Type</TableHead><TableHead>District</TableHead><TableHead>Year</TableHead></>:<><TableHead>Abbreviation</TableHead><TableHead>Service type</TableHead><TableHead>Recruitment authority</TableHead><TableHead>Status</TableHead></>}{admin&&<TableHead/>}</TableRow></TableHeader>
   <TableBody>{data.rows.map(row=><TableRow key={row.id}><TableCell><Avatar className="h-9 w-9 rounded-md"><AvatarImage src={row.image_url||undefined}/><AvatarFallback className="rounded-md"><Icon className="h-4 w-4"/></AvatarFallback></Avatar></TableCell><TableCell className="min-w-[220px]"><div className="font-medium">{row.name}</div>{row.website&&<a href={row.website.startsWith("http")?row.website:"https://"+row.website} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground hover:underline">{row.website}</a>}</TableCell>{kind==="education"?<><TableCell>{row.source_id||"—"}</TableCell><TableCell>{row.institution_type||"—"}</TableCell><TableCell>{geoNames.get(row.geography_id)||"—"}</TableCell><TableCell>{row.established_year||"—"}</TableCell></>:<><TableCell>{row.abbreviation||"—"}</TableCell><TableCell>{row.service_type||"—"}</TableCell><TableCell>{row.recruitment_authority||"—"}</TableCell><TableCell><Badge variant={row.status==="active"?"secondary":"outline"}>{row.status}</Badge></TableCell></>}{admin&&<TableCell><Button size="icon" variant="ghost" onClick={()=>edit(row)} aria-label={"Edit "+row.name}><Pencil className="h-4 w-4"/></Button></TableCell>}</TableRow>)}</TableBody>
  </Table></div>}</CardContent></Card>
  <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{data.count?((page*25)+1)+"–"+Math.min((page+1)*25,data.count)+" of "+data.count:"0 results"}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={!page||isLoading} onClick={()=>setPage(x=>x-1)}>Previous</Button><Button size="sm" variant="outline" disabled={(page+1)*25>=data.count||isLoading} onClick={()=>setPage(x=>x+1)}>Next</Button></div></div>
 </main>
 <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{record?"Edit":"Add"} {kind==="education"?"institution":"service"}</DialogTitle></DialogHeader><div className="space-y-4 py-2">{record?.id&&<ImageUpload bucket={cfg.bucket} path={record.id+"/logo"} value={form.image_url||null} onChange={imageChanged} label="Logo" helperText="PNG, JPG or WebP · up to 5 MB" disabled={saving}/>}<Field label="Name"><Input value={form.name} onChange={e=>setForm(x=>({...x,name:e.target.value}))}/></Field>
 {kind==="education"?<><div className="grid gap-3 sm:grid-cols-2"><Field label="AISHE code"><Input value={form.source_id||""} onChange={e=>setForm(x=>({...x,source_id:e.target.value}))}/></Field><Field label="Institution type"><Input value={form.institution_type||""} onChange={e=>setForm(x=>({...x,institution_type:e.target.value}))}/></Field></div><Field label="Website"><Input value={form.website||""} onChange={e=>setForm(x=>({...x,website:e.target.value}))}/></Field><Field label="Established year"><Input type="number" value={form.established_year||""} onChange={e=>setForm(x=>({...x,established_year:e.target.value}))}/></Field><Field label="District geography UUID"><Input value={form.geography_id||""} onChange={e=>setForm(x=>({...x,geography_id:e.target.value}))}/></Field><Field label="Status"><Select value={form.is_active?"active":"inactive"} onValueChange={v=>setForm(x=>({...x,is_active:v==="active"}))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent></Select></Field></>:<><div className="grid gap-3 sm:grid-cols-2"><Field label="Abbreviation"><Input value={form.abbreviation||""} onChange={e=>setForm(x=>({...x,abbreviation:e.target.value}))}/></Field><Field label="Service type"><Input value={form.service_type||""} onChange={e=>setForm(x=>({...x,service_type:e.target.value}))}/></Field></div><Field label="Parent service"><Select value={form.parent_service_id||"none"} onValueChange={v=>setForm(x=>({...x,parent_service_id:v==="none"?"":v}))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="none">No parent service</SelectItem>{parents.filter(p=>p.id!==record?.id).map(p=><SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></Field><Field label="Recruitment authority"><Input value={form.recruitment_authority||""} onChange={e=>setForm(x=>({...x,recruitment_authority:e.target.value}))}/></Field><Field label="Recruitment examination"><Input value={form.recruitment_examination||""} onChange={e=>setForm(x=>({...x,recruitment_examination:e.target.value}))}/></Field><Field label="Description"><Textarea rows={3} value={form.description||""} onChange={e=>setForm(x=>({...x,description:e.target.value}))}/></Field><Field label="Status"><Select value={form.status||"active"} onValueChange={v=>setForm(x=>({...x,status:v}))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem><SelectItem value="discontinued">Discontinued</SelectItem></SelectContent></Select></Field></>}</div><DialogFooter><Button variant="outline" onClick={()=>setOpen(false)}>Close</Button><Button onClick={save} disabled={saving}>{saving?"Saving…":"Save"}</Button></DialogFooter></DialogContent></Dialog>
 </div>;
}
