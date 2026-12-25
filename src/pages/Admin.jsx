import { useState, useEffect } from "react";
import { BagIcon, TruckIcon, UserIcon, LocationIcon, ClockIcon, CreditCardIcon } from "../components/Icons";
import { formatINRValue, paymentLabel, formatDateTime } from "../utils/format";
import SectionHeader from "../components/SectionHeader";
import { getLocalOrders, updateLocalOrderStatus } from "../utils/localStore";

const STATUS_CLASSES = {
  confirmed: "confirmed",
  processing: "processing",
  "on the way": "onway",
  delivered: "delivered",
  cancelled: "cancelled",
};

const Admin = () => {
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState("all");
  const [updatingOrderId, setUpdatingOrderId] = useState("");

  useEffect(() => {
    setOrders(getLocalOrders());
  }, []);

  const handleRefresh = () => {
    setOrders(getLocalOrders());
  };

  const handleStatusChange = (orderId, nextStatus) => {
    if (!orderId) return;
    setUpdatingOrderId(orderId);
    const updated = updateLocalOrderStatus(orderId, nextStatus);
    if (updated) {
      setOrders((prev) =>
        prev.map((o) => (o.orderId === orderId ? { ...o, status: updated.status } : o))
      );
    }
    setUpdatingOrderId("");
  };

  const filteredOrders =
    filter === "all" ? orders : orders.filter((o) => o.status === filter);

  const totalRevenue = orders.reduce((s, o) => s + (o.total || 0), 0);

  return (
    <section className="admin-page section-padding bg-light">
      <div className="container">
        <SectionHeader
          subtitle="Admin Dashboard"
          title="Order Management"
          desc="Monitor all incoming orders stored in this browser"
        />

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.75rem",
            background: "rgba(184, 115, 51, 0.08)",
            border: "1px solid rgba(184, 115, 51, 0.2)",
            padding: "0.75rem 1.25rem",
            borderRadius: "12px",
            marginBottom: "2rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ color: "#28a745", fontWeight: "bold" }}>●</span>
            <span style={{ fontSize: "0.92rem", fontWeight: "600", color: "var(--text, #3a2a25)" }}>
              Standalone Frontend Mode (Local Browser Storage)
            </span>
          </div>
          <button
            onClick={handleRefresh}
            style={{
              background: "transparent",
              border: "1px solid var(--border, #ccc)",
              padding: "0.4rem 0.9rem",
              borderRadius: "8px",
              cursor: "pointer",
              fontSize: "0.85rem",
              fontWeight: "600",
            }}
          >
            Refresh Orders
          </button>
        </div>

            {/* Stats */}
            <div className="admin-stats">
              <div className="admin-stat">
                <span className="admin-stat-icon">
                  <BagIcon size={22} />
                </span>
                <div>
                  <strong>{orders.length}</strong>
                  <span>Total Orders</span>
                </div>
              </div>
          <div className="admin-stat">
            <span className="admin-stat-icon">
              <CreditCardIcon size={22} />
            </span>
            <div>
              <strong>{formatINRValue(totalRevenue)}</strong>
              <span>Total Revenue</span>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon">
              <TruckIcon size={22} />
            </span>
            <div>
              <strong>{orders.filter((o) => o.status === "confirmed").length}</strong>
              <span>New Orders</span>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="admin-filters">
          {["all", "confirmed", "processing", "on the way", "delivered", "cancelled"].map((f) => (
            <button
              key={f}
              className={`admin-filter ${filter === f ? "active" : ""}`}
              onClick={() => setFilter(f)}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        {filteredOrders.length === 0 && (
          <div className="admin-empty">
            <BagIcon size={48} />
            <h3>No orders found</h3>
            <p>New orders placed on the checkout page will appear here instantly.</p>
          </div>
        )}

        {/* Orders List */}
        {filteredOrders.length > 0 && (
          <div className="admin-orders">
            {filteredOrders.map((order) => (
              <div key={order.orderId || order.id} className="admin-order">
                <div className="admin-order-header">
                  <div className="admin-order-id">
                    <strong>{order.orderId}</strong>
                    <span>
                      <ClockIcon size={13} /> {formatDateTime(order.createdAt)}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                    <span className={`admin-order-status ${STATUS_CLASSES[order.status] || "default"}`}>
                      {order.status}
                    </span>
                    <select
                      aria-label={`Order status for ${order.orderId}`}
                      value={order.status || "confirmed"}
                      disabled={updatingOrderId === order.orderId}
                      onChange={(e) => handleStatusChange(order.orderId, e.target.value)}
                      style={{
                        padding: "0.3rem 0.6rem",
                        borderRadius: "8px",
                        border: "1px solid var(--border, #d1c1b1)",
                        fontSize: "0.82rem",
                        background: "#fff",
                        cursor: "pointer",
                      }}
                    >
                      <option value="confirmed">Confirmed</option>
                      <option value="processing">Processing</option>
                      <option value="on the way">On the Way</option>
                      <option value="delivered">Delivered</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="admin-order-body">
                  <div className="admin-order-section">
                    <h5><UserIcon size={14} /> Customer</h5>
                    <p>
                      <strong>{order.customer?.name || "Guest Customer"}</strong>
                      <br />
                      {order.customer?.phone || "—"}
                      {order.customer?.email && <><br />{order.customer.email}</>}
                    </p>
                  </div>

                  <div className="admin-order-section">
                    <h5><LocationIcon size={14} /> Delivery Address</h5>
                    <p>
                      {order.address?.house}, {order.address?.area}
                      <br />
                      {order.address?.city}, {order.address?.state} - {order.address?.pincode}
                    </p>
                  </div>

                  <div className="admin-order-section">
                    <h5><BagIcon size={14} /> Items</h5>
                    <div className="admin-order-items">
                      {order.items?.map((item, idx) => (
                        <span key={idx} className="admin-order-item">
                          {item.name} × {item.quantity}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="admin-order-section">
                    <h5><CreditCardIcon size={14} /> Payment</h5>
                    <p>{paymentLabel(order.payment?.method)}</p>
                    {order.payment?.details && (
                      <span className="admin-payment-detail">
                        {typeof order.payment.details === "object"
                          ? order.payment.details.utr
                            ? `UTR: ${order.payment.details.utr} (${order.payment.details.mode || "UPI"})`
                            : order.payment.details.last4
                            ? `•••• •••• •••• ${order.payment.details.last4}`
                            : JSON.stringify(order.payment.details)
                          : order.payment.details}
                      </span>
                    )}
                    {order.delivery && (
                      <p className="admin-delivery">
                        <TruckIcon size={13} /> {order.delivery.label} · Arrives {order.delivery.expectedDate}
                      </p>
                    )}
                  </div>
                </div>

                <div className="admin-order-footer">
                  {order.notes && <span className="admin-order-notes">Note: {order.notes}</span>}
                  <div className="admin-order-total">
                    <span>Total</span>
                    <strong>{formatINRValue(order.total)}</strong>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default Admin;
