import { dateTime, money, number } from "../lib/format";
import type { Order } from "../types";

export function OrdersTable({ orders }: { orders: Order[] }) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Idő</th>
            <th>Piac</th>
            <th>Portfólió</th>
            <th>Irány</th>
            <th>Típus</th>
            <th>Mennyiség</th>
            <th>Teljesülési ár</th>
            <th>Díj</th>
            <th>Állapot</th>
          </tr>
        </thead>
        <tbody>
          {orders.length === 0 ? (
            <tr>
              <td colSpan={9} className="empty-cell">Még nincs virtuális megbízás.</td>
            </tr>
          ) : (
            orders.slice(0, 100).map((order) => (
              <tr key={order.id}>
                <td>{dateTime(order.createdAt)}</td>
                <td className="symbol-cell">{order.symbol}</td>
                <td>{order.portfolioId ?? "—"}</td>
                <td><span className={`side side-${order.side.toLowerCase()}`}>{order.side}</span></td>
                <td>{order.type}</td>
                <td>{number(order.quantity, 8)}</td>
                <td>{order.fillPrice === undefined ? "—" : money(order.fillPrice)}</td>
                <td>{order.fee === undefined ? "—" : money(order.fee, 4)}</td>
                <td><span className={`order-status status-${order.status.toLowerCase()}`}>{order.status}</span></td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
