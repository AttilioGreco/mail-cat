import { List, type ListImperativeAPI, type RowComponentProps } from 'react-window';
import { MAIL_ROW_HEIGHT, MailRow } from '@/entities/message';
import type { ListItem } from '../model/dayGroups';

const HEADING_HEIGHT = 32;

interface RowProps {
  items: ListItem[];
  openId: string | null;
  multiIds: string[];
  onSelect: (id: string, e: React.MouseEvent | React.KeyboardEvent) => void;
  onToggle: (id: string) => void;
  /** Set where a double click edits the row, as in Drafts. */
  onOpen?: (id: string) => void;
  onMenu: (id: string, x: number, y: number) => void;
}

interface MailItemsProps extends RowProps {
  listRef: React.Ref<ListImperativeAPI>;
}

/** The scrolling part of the list: period headings and mail rows. */
export function MailItems({ listRef, ...rowProps }: MailItemsProps) {
  return (
    <div className="flex-1 overflow-hidden">
      <List
        listRef={listRef}
        style={{ height: '100%', width: '100%' }}
        rowComponent={Item}
        rowCount={rowProps.items.length}
        rowHeight={(index, { items }) => ('heading' in items[index] ? HEADING_HEIGHT : MAIL_ROW_HEIGHT)}
        rowProps={rowProps}
      />
    </div>
  );
}

function Item({ index, style, items, openId, multiIds, onSelect, onToggle, onOpen, onMenu }: RowComponentProps<RowProps>) {
  const item = items[index];
  if ('heading' in item) {
    return (
      <div style={style} className="truncate px-5 pt-[9px] text-xs leading-[18px] font-semibold text-muted-foreground">
        {item.heading}
      </div>
    );
  }
  const { row } = item;
  const isOpen = openId === row.id;
  return (
    <MailRow
      row={row}
      isOpen={isOpen}
      isSelected={isOpen || multiIds.includes(row.id)}
      multi={multiIds.length > 1}
      onSelect={(e) => onSelect(row.id, e)}
      onToggle={() => onToggle(row.id)}
      onOpen={onOpen && (() => onOpen(row.id))}
      onContextMenu={(x, y) => onMenu(row.id, x, y)}
      style={style}
    />
  );
}
