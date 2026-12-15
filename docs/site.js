
const $=s=>document.querySelector(s),pic=$('#zoom img'),box=$('dialog'),reduced=matchMedia('(prefers-reduced-motion:reduce)').matches
const en=document.documentElement.lang==='en'
const shots=en?[['atelier',$('figcaption').textContent],['agents','Choose Codex, Claude Code, a compatible API or a local model.'],['skills','Add the design guidelines your agent should follow.']]:[['atelier',$('figcaption').textContent],['agents','Choisissez entre Codex, Claude Code, une API compatible ou un modèle local.'],['skills','Ajoutez les règles de design à transmettre à votre agent.']]
document.querySelectorAll('.tabs button').forEach((btn,i,all)=>btn.onclick=()=>{all.forEach(b=>b.setAttribute('aria-pressed',b===btn));pic.src=shots[i][0]+'.png';pic.alt=$('figcaption').textContent=shots[i][1];if(!reduced)pic.animate([{opacity:.3,transform:'scale(.98)'},{}],350)})
$('#zoom').onclick=()=>{$('dialog img').src=pic.src;$('dialog img').alt=pic.alt;box.showModal()};box.onclick=()=>box.close()
$('#copy').onclick=async e=>{try{await navigator.clipboard.writeText($('pre').textContent);$('#copy').textContent=en?'Copied ✓':'Copié ✓'}catch{getSelection().selectAllChildren($('pre'));$('#copy').textContent=en?'Selected · Ctrl+C':'Sélectionné · Ctrl+C'}}
const c=$('canvas'),ctx=c.getContext('2d')
function draw(t){let w=c.width=c.clientWidth,h=c.height=c.clientHeight;ctx.fillStyle='#baa3ff';for(let j=0;j<20;j++){ctx.globalAlpha=.16+j*.016;for(let x=0;x<w;x+=6){let y=h*.53+Math.sin(x/w*7+t*.00045+j*.061)*h*.125+j*4;ctx.fillRect(x,y,1.5,1.5)}}if(!reduced&&scrollY<h)requestAnimationFrame(draw)}
draw(0)
if(!reduced){let off=false;addEventListener('scroll',()=>{if(off&&scrollY<c.height)requestAnimationFrame(draw);off=scrollY>=c.height});const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.animate([{opacity:0,transform:'translateY(25px)'},{}],550);io.unobserve(e.target)}}));document.querySelectorAll('article,details').forEach(el=>{io.observe(el);el.onpointermove=e=>{let r=el.getBoundingClientRect();el.style.setProperty('--x',e.clientX-r.left+'px');el.style.setProperty('--y',e.clientY-r.top+'px')}})}

