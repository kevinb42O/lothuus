'use client';
import { displayProductTitle } from '@/lib/product-title';

import { MosaicPhoto } from './mosaic-photo';
import { useEffect, useRef, useState } from 'react';
import { categoryLabel, type CollectionObject } from '@/lib/collection';
import { collectionColumns } from '@/lib/filter-transition';
import { HeartButton } from './heart-button';
import { useVisibleMosaicPhotos } from './use-visible-mosaic-photos';
import { PickupCard, pickupPlacements } from './pickup-card';

type Props={objects:CollectionObject[];filterKey:string;focused:boolean;saved:string[];onToggle:(id:string)=>void;onOpen:(object:CollectionObject)=>void};

/** Ordinary document-flow tiles: no animation engine, transformed grid or scroll RAF. */
export function NativeMosaic({objects,filterKey,focused,saved,onToggle,onOpen}:Props){
  const grid=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  const columns=collectionColumns(width,focused);
  const gap=focused?(width>500?14:10):(width>500?10:7);
  const cell=Math.max(1,(width-(columns-1)*gap)/columns);
  const pickups=pickupPlacements(objects.length,columns,width > 0 ? cell : 0,focused);
  const visible=useVisibleMosaicPhotos(grid,`${width}:${filterKey}:${objects.map(object=>object.id).join(',')}`);
  useEffect(()=>{
    const element=grid.current;if(!element)return;
    const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    observer.observe(element);return()=>observer.disconnect();
  },[]);
  return <div className="mosaic-wrap">
    <div ref={grid} className="mosaic-native" data-filter={filterKey} data-focused={focused} aria-label="Objectencollectie"
      style={{gridTemplateColumns:`repeat(${columns}, minmax(0, 1fr))`,gap}}>
      {objects.flatMap((object,index)=>{
        const tile=<div key={object.id} className="object-tile" data-id={object.id} data-present="true" data-column={index%columns} data-row={Math.floor(index/columns)}>
        <button className="object-button" data-object={object.id}
          aria-label={`${displayProductTitle(object.title)}, ${categoryLabel(object.category)}. ${object.availability==='reserved'?'Gereserveerd. ':object.availability==='sold'?'Verkocht. ':''}Bekijk het object`}
          onClick={()=>onOpen(object)}
          onKeyDown={event=>{
            const deltas:Record<string,number>={ArrowRight:1,ArrowLeft:-1,ArrowDown:columns,ArrowUp:-columns,Home:-index,End:objects.length-1-index};
            if(!(event.key in deltas))return;
            event.preventDefault();
            const next=Math.max(0,Math.min(objects.length-1,index+deltas[event.key]));
            grid.current?.querySelector<HTMLButtonElement>(`[data-object="${objects[next].id}"]`)?.focus();
          }}>
          <span className="object-photograph">{width>0&&visible.has(object.id)&&<MosaicPhoto key={object.image} object={object} width={cell}/>}</span>
          {object.availability&&object.availability!=='available'&&<span className={`stock-badge ${object.availability}`}>{object.availability==='reserved'?'Gereserveerd':'Verkocht'}</span>}
        </button>
        <HeartButton className={`grid-heart ${saved.includes(object.id)?'saved-marker':''}`} selected={saved.includes(object.id)} size={22}
          aria-label={`${saved.includes(object.id)?'Verwijder':'Bewaar'} ${displayProductTitle(object.title)} ${saved.includes(object.id)?'uit':'in'} je selectie`} onClick={()=>onToggle(object.id)}/>
        </div>;
        const pickup = pickups.find(pickup => pickup.beforeIndex === index);
        if (!pickup) return [tile];
        return [<div key={pickup.hash} className="mosaic-pickup" style={{ gridColumn: `${pickup.column + 1} / span ${pickup.span}`, gridRow: pickup.row + 1, height: pickup.height }}><PickupCard hash={pickup.hash} /></div>, tile];
      })}
    </div>
    <p className="sr-only" aria-live="polite">{objects.length} objecten in de collectie.</p>
  </div>;
}
