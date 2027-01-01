import { getDefaultPortalForRole, isNavItemAllowedForRole } from "@/lib/portal-routing";

export const portals = [
  { title: "Warehouse Yard Portal", href: "/warehouse-portal" },
  { title: "Delivery Driver App", href: "/delivery-portal" },
];

const groups = [
  {
    group: "Overview",
    items: [
      {
        title: "Dashboard",
        icon: "LayoutDashboard",
        links: [{ title: "Dashboard", href: "/dashboard" }],
      },
    ],
  },
  {
    group: "Business",
    items: [
      {
        title: "Customers & Sites",
        icon: "Users2",
        links: [{ title: "Customers & Sites", href: "/customers" }],
      },
      {
        title: "Inventory Management",
        icon: "Boxes",
        links: [
          { title: "Inventory Hub", href: "/inventory" },
          { title: "Material Catalogue", href: "/materials" },
          { title: "Warehouses & Yards", href: "/warehouses" },
          { title: "Field Held Equipment", href: "/rentals/held-stock" },
          { title: "Movement Ledger", href: "/movements" },
          { title: "Hiring Notes (HDN/HRN)", href: "/hiring-notes" },
          { title: "Centering Material Repairs", href: "/material-maintenance" },
        ],
      },
      {
        title: "Procurement",
        icon: "ShoppingBag",
        links: [
          { title: "Purchases & GRN", href: "/purchases" },
          { title: "Purchase Bills", href: "/purchases/bills" },
          { title: "Suppliers", href: "/suppliers" },
        ],
      },
    ],
  },
  {
    group: "Operations",
    items: [
      {
        title: "Delivery Notes",
        icon: "Truck",
        links: [{ title: "Delivery Notes (DN)", href: "/delivery-notes" }],
      },
      {
        title: "Material Returns",
        icon: "RotateCcw",
        links: [{ title: "Material Returns (MRN)", href: "/return-notes" }],
      },
      {
        title: "Transfers",
        icon: "ArrowLeftRight",
        links: [
          { title: "Direct Transfers (DSTN)", href: "/operations/direct-transfers" },
          { title: "Stock Transfers (STN)", href: "/stock-transfers" },
        ],
      },
      {
        title: "Rental Operations",
        icon: "ReceiptIndianRupee",
        links: [
          { title: "Rental Operations", href: "/rentals" },
          { title: "Rental Agreements", href: "/rentals/agreements" },
          { title: "Monthly Statements", href: "/rentals/statements" },
          { title: "Damage & Loss Claims", href: "/rentals/damage-loss" },
          { title: "Site Closure & Settlement", href: "/rentals/closures" },
        ],
      },
    ],
  },
  {
    group: "Finance",
    items: [
      { title: "Invoices", icon: "FileText", links: [{ title: "Tax Invoices", href: "/invoices" }] },
      {
        title: "Receipts & Payments",
        icon: "IndianRupee",
        links: [{ title: "Receipts & Payments", href: "/accounting/payments" }],
      },
      {
        title: "Accounting",
        icon: "BookOpen",
        links: [
          { title: "Financial Overview", href: "/accounting" },
          { title: "Ledger & Journal Entries", href: "/accounting/journals" },
          { title: "GST Reports", href: "/accounting/gst" },
          { title: "Financial Statements", href: "/accounting/reports" },
        ],
      },
    ],
  },
  {
    group: "Resources",
    items: [
      {
        title: "Fleet Management",
        icon: "Truck",
        links: [
          { title: "Fleet Overview", href: "/fleet" },
          { title: "Company Vehicles", href: "/fleet/vehicles" },
          { title: "Drivers Master", href: "/fleet/drivers" },
          { title: "Vehicle Trips", href: "/fleet/trips" },
          { title: "Fuel Management", href: "/fleet/fuel" },
          { title: "Vehicle Maintenance", href: "/fleet/maintenance" },
        ],
      },
      {
        title: "Labour Management",
        icon: "HardHat",
        links: [
          { title: "Labour Overview", href: "/labour" },
          { title: "Workforce Register", href: "/labour/workers" },
          { title: "Daily Attendance", href: "/labour/attendance" },
          { title: "Wage Settlements", href: "/labour/wages" },
          { title: "Labour Advances", href: "/labour/advances" },
        ],
      },
    ],
  },
  {
    group: "Insights",
    items: [
      {
        title: "Reports",
        icon: "FileSpreadsheet",
        links: [
          { title: "Reports Hub", href: "/reports" },
          { title: "Rental Analytics", href: "/reports/rentals" },
          { title: "Customer Receivables", href: "/reports/customers" },
          { title: "Inventory Custody", href: "/reports/inventory" },
          { title: "Financial Statements", href: "/reports/financial" },
          { title: "Fleet & Mileage", href: "/reports/fleet" },
          { title: "Labour & Wages", href: "/reports/labour" },
          { title: "Material Repairs", href: "/reports/maintenance" },
        ],
      },
    ],
  },
  {
    group: "System",
    items: [
      {
        title: "Settings",
        icon: "Settings",
        links: [
          { title: "Company Profile", href: "/company" },
          { title: "Branches", href: "/branches" },
          { title: "Users", href: "/users" },
          { title: "Roles & Permissions", href: "/roles" },
          { title: "Financial Year & Period Locks", href: "/accounting/periods" },
        { title: "Document Settings", href: "/document-settings" },
          { title: "Audit Logs", href: "/audit-logs" },
        ],
      },
    ],
  },
] as const;

type Module = {
  title: string;
  icon: (typeof groups)[number]["items"][number]["icon"] | "Warehouse";
  links: { title: string; href: string }[];
};

export function navigationForRole(role?: string) {
  const visible = groups
    .map(({ group, items }) => ({
      group,
      items: items
        .map<Module>((item) => {
          const links = item.links.filter((link) => isNavItemAllowedForRole(role, link.href));
          const title = links.length === 1 && item.links.length > 1 ? links[0].title : item.title;
          return { title, icon: item.icon, links };
        })
        .filter((item) => item.links.length),
    }))
    .filter((section) => section.items.length);

  // Staff keep their workspace one tap away. Executives switch via the profile menu.
  const home = portals.find((portal) => portal.href === getDefaultPortalForRole(role));
  if (home && isNavItemAllowedForRole(role, home.href)) {
    visible.unshift({
      group: "Overview",
      items: [{ title: home.title, icon: home === portals[0] ? "Warehouse" : "Truck", links: [home] }],
    });
  }
  return visible;
}

export function activeHref(sections: ReturnType<typeof navigationForRole>, pathname: string) {
  let current = "";
  for (const section of sections) {
    for (const item of section.items) {
      for (const { href } of item.links) {
        if (href.length > current.length && (pathname === href || pathname.startsWith(href + "/"))) {
          current = href;
        }
      }
    }
  }
  return current;
}
