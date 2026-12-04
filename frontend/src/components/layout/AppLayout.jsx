import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Droplets, KeyRound, LogOut, Menu, Search } from "lucide-react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { NAVIGATION, sectionName } from "./navigation.js";
import { customersApi, projectsApi, quotationsApi } from "../../api/services.js";
import { Button } from "../ui/core.jsx";

function Sidebar({ open, onNavigate }) {
  const { can } = useAuth();
  const location = useLocation();
  const groups = useMemo(() => NAVIGATION
    .map((group) => (group.items ? { ...group, items: group.items.filter((item) => can(item.permission)) } : group))
    .filter((group) => (group.items ? group.items.length > 0 : can(group.permission))), [can]);

  const activeGroup = groups.find((group) => group.items?.some((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)))?.id;
  const [expanded, setExpanded] = useState(() => new Set([activeGroup].filter(Boolean)));
  useEffect(() => {
    if (activeGroup) setExpanded((current) => (current.has(activeGroup) ? current : new Set([...current, activeGroup])));
  }, [activeGroup]);

  const toggle = (id) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <aside className={`sidebar${open ? " open" : ""}`} aria-label="Navegación principal">
      <div className="sidebar-brand">
        <div className="logo"><Droplets size={18} aria-hidden="true" /></div>
        <div>
          <strong>AquaControl 360</strong>
          <span>SOIL-MEX · Gestión de pozos</span>
        </div>
      </div>
      <nav>
        {groups.map((group) => {
          const Icon = group.icon;
          if (!group.items) {
            return (
              <NavLink key={group.id} to={group.to} end className={({ isActive }) => `nav-link top${isActive ? " active" : ""}`} onClick={onNavigate}>
                <Icon size={17} aria-hidden="true" /> {group.label}
              </NavLink>
            );
          }
          const isOpen = expanded.has(group.id);
          return (
            <div key={group.id} className="nav-section">
              <button className={`nav-section-title${isOpen ? " open" : ""}`} onClick={() => toggle(group.id)} aria-expanded={isOpen}>
                <Icon size={17} aria-hidden="true" /> {group.label}
                <ChevronRight size={14} className="chev" aria-hidden="true" />
              </button>
              {isOpen && group.items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`} onClick={onNavigate}>
                  {item.label}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="sidebar-footer">Sistema Integral de Gestión de Pozos de Agua</div>
    </aside>
  );
}

/** Búsqueda global sobre los listados que aceptan el parámetro q en el backend. */
function GlobalSearch() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(term.trim()), 300);
    return () => window.clearTimeout(id);
  }, [term]);
  useEffect(() => {
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const enabled = debounced.length >= 2;
  const customers = useQuery({ queryKey: ["search", "customers", debounced], queryFn: () => customersApi.list({ q: debounced, pageSize: 5, isActive: "all" }), enabled: enabled && can("customers.read") });
  const projects = useQuery({ queryKey: ["search", "projects", debounced], queryFn: () => projectsApi.list({ q: debounced, pageSize: 5 }), enabled: enabled && can("projects.read") });
  const quotations = useQuery({ queryKey: ["search", "quotations", debounced], queryFn: () => quotationsApi.list({ q: debounced, pageSize: 5 }), enabled: enabled && can("quotations.read") });

  const groups = [
    { label: "Proyectos", rows: (projects.data?.projects || []).map((p) => ({ key: `p${p.id}`, title: `${p.projectCode} · ${p.name}`, sub: p.customerName, to: `/proyectos/${p.id}` })) },
    { label: "Clientes", rows: (customers.data?.customers || []).map((c) => ({ key: `c${c.id}`, title: c.businessName, sub: c.taxId || c.email || "", to: `/comercial/clientes/${c.id}` })) },
    { label: "Cotizaciones", rows: (quotations.data?.quotations || []).map((q) => ({ key: `q${q.id}`, title: q.quotationNumber, sub: q.customerName, to: `/comercial/cotizaciones/${q.id}` })) }
  ].filter((group) => group.rows.length);
  const loading = customers.isFetching || projects.isFetching || quotations.isFetching;

  const go = (to) => { setOpen(false); setTerm(""); navigate(to); };

  return (
    <div className="global-search" ref={ref}>
      <Search size={15} className="icon" aria-hidden="true" />
      <input
        className="input"
        type="search"
        placeholder="Buscar proyectos, clientes, cotizaciones…"
        aria-label="Búsqueda global"
        value={term}
        onChange={(event) => { setTerm(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      />
      {open && enabled && (
        <div className="search-results" role="listbox">
          {loading && !groups.length && <div className="search-group">Buscando…</div>}
          {!loading && !groups.length && <div className="search-group">Sin coincidencias</div>}
          {groups.map((group) => (
            <div key={group.label}>
              <div className="search-group">{group.label}</div>
              {group.rows.map((row) => (
                <button key={row.key} className="search-item" onClick={() => go(row.to)} role="option">
                  {row.title}
                  {row.sub && <small>{row.sub}</small>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const initials = (user?.fullName || "?").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <div className="user-menu" ref={ref}>
      <button className="user-button" onClick={() => setOpen((value) => !value)} aria-haspopup="menu" aria-expanded={open}>
        <span className="avatar" aria-hidden="true">{initials}</span>
        <span className="user-meta">
          <strong>{user?.fullName}</strong>
          <span>{user?.role}</span>
        </span>
      </button>
      {open && (
        <div className="dropdown" role="menu">
          <div style={{ padding: "8px 10px" }}>
            <strong style={{ display: "block", fontSize: 13 }}>{user?.fullName}</strong>
            <span className="muted small">{user?.email}</span>
          </div>
          <hr />
          <button role="menuitem" onClick={() => { setOpen(false); navigate("/configuracion/perfil"); }}><KeyRound size={15} /> Mi cuenta y contraseña</button>
          <button role="menuitem" onClick={() => { setOpen(false); logout(); navigate("/login"); }}><LogOut size={15} /> Cerrar sesión</button>
        </div>
      )}
    </div>
  );
}

export function AppLayout() {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { setMenuOpen(false); window.scrollTo(0, 0); }, [location.pathname]);

  return (
    <div className="app-shell">
      <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      <div className={`backdrop${menuOpen ? " show" : ""}`} onClick={() => setMenuOpen(false)} aria-hidden="true" />
      <div className="main">
        <header className="topbar">
          <Button variant="ghost" icon={Menu} className="menu-toggle" onClick={() => setMenuOpen(true)} aria-label="Abrir menú" />
          <span className="section-name">{sectionName(location.pathname)}</span>
          <span className="spacer" />
          <GlobalSearch />
          <UserMenu />
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
