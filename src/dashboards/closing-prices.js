// Only a small, unquoted daily close format is accepted. Local file contents stay in memory.
export function readCloses(text) {
  const [header,...lines]=text.trim().split(/\r?\n/);
  if (header.toLowerCase()!=='date,symbol,venue,currency,close' || !lines.length || lines.length>5000) {
    throw new Error('Expected date,symbol,venue,currency,close and 1–5,000 daily rows.');
  }
  const groups=new Map();
  lines.forEach((line,i)=>{
    const fields=line.split(',');
    const [date,symbol,venue,currency,raw]=fields;
    const key=[symbol,venue,currency].join(' · ');
    const pointTime=Date.parse(date);
    if (fields.length!==5 || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(pointTime) ||
        new Date(pointTime).toISOString().slice(0,10)!==date || pointTime>Date.now() ||
        !/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(symbol) || !/^[A-Z0-9]{2,12}$/.test(venue) ||
        !/^[A-Z]{3}$/.test(currency) || !/^\d{1,12}(\.\d{1,8})?$/.test(raw) || Number(raw)<=0) throw new Error('Check row '+(i+2)+'. Use ISO dates and uppercase identifiers.');
    if(!groups.has(key)) groups.set(key,new Map());
    const days=groups.get(key);
    if(days.has(date)) throw new Error('Repeated date for '+key+' on row '+(i+2));
    days.set(date,{date,close:Number(raw)});
  });
  if(groups.size>50) throw new Error('Limit the import to 50 instruments.');
  return new Map([...groups].map(([key,days])=>[key,[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))]));
}

export function priceChart(points,{noun='closes',column='Close'}={}) {
  const values=points.map(p=>p.close);
  const low=Math.min(...values),high=Math.max(...values);
  const last=points.at(-1);
  const coords=points.map((p,i)=>[5+510*i/Math.max(1,points.length-1),high===low?65:120-110*(p.close-low)/(high-low)].join(',')).join(' ');
  return '<h3>'+last.close+' <small>at '+last.date+'</small></h3>'+
    (points.length===1?'<p>One observation available.</p>':'<svg role="img" aria-label="Daily '+noun+' by observation, low '+low+', high '+high+'" viewBox="0 0 520 130"><polyline stroke="currentColor" fill="none" stroke-width="2" points="'+coords+'"/></svg><p>'+points[0].date+' to '+last.date+' · '+points.length+' '+noun+' · low '+low+' · high '+high+'</p>')+
    '<details><summary>View prices</summary><table><thead><tr><th>Date</th><th>'+column+'</th></tr></thead><tbody>'+[...points].reverse().map(p=>'<tr><td>'+p.date+'</td><td>'+p.close+'</td></tr>').join('')+'</tbody></table></details>';
}
