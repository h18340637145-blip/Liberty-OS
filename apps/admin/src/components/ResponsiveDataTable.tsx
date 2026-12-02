'use client';

import { type CSSProperties, type ReactNode, useId } from 'react';

export interface DataColumn<T> {
  header: string;
  render: (row: T) => ReactNode;
}

interface ResponsiveDataTableProps<T> {
  caption: string;
  rowKey: (row: T) => string;
  rowHeader: {
    header: string;
    render: (row: T) => ReactNode;
  };
  columns: ReadonlyArray<DataColumn<T>>;
  rows: ReadonlyArray<T>;
  emptyText?: string;
  toolbar?: ReactNode;
}

export function ResponsiveDataTable<T>({
  caption,
  rowKey,
  rowHeader,
  columns,
  rows,
  emptyText = '当前筛选条件下暂无记录',
  toolbar,
}: ResponsiveDataTableProps<T>) {
  const captionId = useId();

  const labelVars: Record<string, string> = {};
  columns.forEach((col, idx) => {
    labelVars[`--label-${idx + 2}`] = `"${col.header.replace(/"/g, '')}"`;
  });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#5b645e]">
        <span>
          <strong className="font-semibold text-[#18201b]">{caption}</strong> · 共{' '}
          <span className="tabular-nums font-semibold text-[#1d6b52]">{rows.length}</span> 条记录
        </span>
        {toolbar ? <div>{toolbar}</div> : null}
      </div>
      <div tabIndex={0} role="region" aria-labelledby={captionId} className="table-wrapper">
        <table style={labelVars as CSSProperties}>
          <caption id={captionId} className="sr-only">
            {caption}
          </caption>
          <thead>
            <tr>
              <th scope="col">{rowHeader.header}</th>
              {columns.map((col) => (
                <th key={col.header} scope="col">
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="py-8 text-center text-sm text-[#5b645e]">
                  {emptyText}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={rowKey(row)} className="hover:bg-[#f8f7f2]">
                  <th scope="row">{rowHeader.render(row)}</th>
                  {columns.map((col, idx) => (
                    <td key={col.header} data-col={idx + 2}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
