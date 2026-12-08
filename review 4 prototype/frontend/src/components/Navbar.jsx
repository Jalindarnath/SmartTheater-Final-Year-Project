import React from 'react';
import { NavLink, Link } from 'react-router-dom';
import { Film, LifeBuoy, ShieldCheck } from 'lucide-react';

export default function Navbar() {
  return (
    <header className="site-header">
      <div className="header-container">
        <Link to="/" className="brand-link">
          <div className="brand-icon">
            <Film size={20} />
          </div>
          <div>
            <span className="brand-text">SmartTheater</span>
          </div>
        </Link>

        <nav className="nav-links">
          <NavLink 
            to="/" 
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            end
          >
            <Film size={16} />
            <span>Movies</span>
          </NavLink>

          <NavLink 
            to="/support" 
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <LifeBuoy size={16} />
            <span>Support Triage</span>
          </NavLink>

          <NavLink 
            to="/admin" 
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <ShieldCheck size={16} />
            <span>Admin Queue</span>
          </NavLink>
        </nav>
      </div>
    </header>
  );
}
