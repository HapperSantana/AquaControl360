import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, EmptyState, ErrorState, Loader } from "./core.jsx";

/**
 * Tabla reutilizable.
 * columns: [{ key, header, render?(row), className?, align?: 'num' }]
 */
export function DataTable({ columns, rows, rowKey = "id", onRowClick, loading, error, onRetry, empty, footer }) {
  if (loading) return <Loader />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!rows?.length) return empty || <EmptyState />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={column.align === "num" ? "num" : column.className}>{column.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={typeof rowKey === "function" ? rowKey(row, index) : row[rowKey] ?? index}
              className={onRowClick ? "clickable" : undefined}
              onClick={onRowClick ? (event) => { if (!event.target.closest("button, a, input, select")) onRowClick(row); } : undefined}
            >
              {columns.map((column) => (
                <td key={column.key} className={column.align === "num" ? "num" : column.className}>
                  {column.render ? column.render(row) : row[column.key] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

export function Pagination({ pagination, onPage }) {
  if (!pagination) return null;
  const { page, totalPages, total, pageSize } = pagination;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="pagination">
      <span>{total === 0 ? "Sin resultados" : `Mostrando ${from}–${to} de ${total}`}</span>
      <div className="row">
        <Button variant="secondary" size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Página anterior" />
        <span>Página {page} de {Math.max(1, totalPages)}</span>
        <Button variant="secondary" size="sm" icon={ChevronRight} disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Página siguiente" />
      </div>
    </div>
  );
}
