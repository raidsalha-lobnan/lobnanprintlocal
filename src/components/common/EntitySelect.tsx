import React, {useMemo} from 'react';
import {AutocompleteCombobox, type ComboboxOption, type EntityType} from './AutocompleteCombobox';

type NativeSelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export interface EntitySelectProps extends Omit<NativeSelectProps,'onChange'|'onInput'> {
  onChange?: React.ChangeEventHandler<HTMLSelectElement>;
  entityType?: EntityType;
  itemOrder?: 'catalog' | 'sales';
}

/** Read real JSX <option>s, including lists/fragments, and retain their IDs,
 * labels, status and order. Accounting updates still go through the caller's
 * existing select onChange handler; this component only changes the UI.
 */
export function entitySelectOptions(children: React.ReactNode): ComboboxOption[] {
  const result:ComboboxOption[]=[];
  const text=(v:React.ReactNode):string=>{
    if(v===null||v===undefined||typeof v==='boolean')return '';
    if(typeof v==='string'||typeof v==='number')return String(v);
    if(Array.isArray(v))return v.map(text).join(' ');
    if(React.isValidElement(v))return text((v.props as {children?:React.ReactNode}).children);
    return '';
  };
  const walk=(value:React.ReactNode)=>{
    React.Children.forEach(value,child=>{
      if(!React.isValidElement(child))return;
      const props=child.props as {value?:string|number,children?:React.ReactNode,
        label?:string,disabled?:boolean};
      if(child.type==='option'){
        const name=String(props.label||text(props.children)).replace(/\s+/g,' ').trim();
        const id=String(props.value??name);
        result.push({id,name,disabled:Boolean(props.disabled)});
      }else if(child.type===React.Fragment || child.type==='optgroup'){
        walk(props.children);
      }
    });
  };
  walk(children);
  return result;
}

/** Keep the original handler's ID contract: only a confirmed matching result
 * changes the selected accounting record; opening the list never mutates it.
 */
export function emitEntitySelectChange(
  onChange: React.ChangeEventHandler<HTMLSelectElement> | undefined,
  id: string,
  previousId: string
): void {
  if (!onChange || id === previousId) return;
  onChange({target:{value:id},currentTarget:{value:id}} as unknown as React.ChangeEvent<HTMLSelectElement>);
}

/** Drop-in searchable replacement for entity-valued native <select> fields.
 * Only commit selection on a matching option; never create a party or stock
 * item by typing arbitrary text.
 */
export const EntitySelect:React.FC<EntitySelectProps>=({
  children,value,defaultValue,onChange,entityType='general',itemOrder,disabled,required,
  className='',id,title,'aria-label':ariaLabel
})=>{
  const options=useMemo(()=>entitySelectOptions(children),[children]);
  const selectedId=String(value??defaultValue??'');
  const selected=options.find(x=>x.id===selectedId);
  const selectValue=(id:string)=>emitEntitySelectChange(onChange,id,selectedId);
  return (
    <div className="w-full" title={title} aria-label={ariaLabel}>
      <AutocompleteCombobox
        id={id}
        ariaLabel={ariaLabel}
        key={entityType}
        entityType={entityType}
        itemOrder={itemOrder}
        items={options}
        selectedId={selectedId}
        value={selected?.name||''}
        onSelect={option=>{if(option.id)selectValue(option.id);else selectValue('');}}
        allowQuickAdd={false}
        showAllOnOpen
        disabled={disabled}
        required={required}
        placeholder={ariaLabel||'ابحث بالاسم أو الرقم واختر من النتائج...'}
        className="w-full"
        inputClassName={className}
      />
    </div>
  );
};
