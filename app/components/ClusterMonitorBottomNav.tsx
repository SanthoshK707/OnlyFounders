"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MonitorPlay, Users, DoorOpen, UserCircle, FileText } from "lucide-react";

const navItems = [
    { href: "/cluster-monitor/system", icon: MonitorPlay, label: "System" },
    { href: "/cluster-monitor/clusters", icon: Users, label: "Clusters" },
    { href: "/cluster-monitor/dashboard", icon: DoorOpen, label: "Gate" },
    { href: "/cluster-monitor/users", icon: UserCircle, label: "Users" },
    { href: "/cluster-monitor/logs", icon: FileText, label: "Logs" },
];

export default function ClusterMonitorBottomNav() {
    const pathname = usePathname();

    return (
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-[#0A0A0A]/95 backdrop-blur-md border-t border-[#262626] pb-6 pt-3 px-4">
            <div className="flex justify-between items-center max-w-lg mx-auto">
                {navItems.map((item) => {
                    const isActive = pathname === item.href ||
                        pathname.startsWith(item.href);

                    return (
                        <Link
                            key={item.label}
                            href={item.href}
                            className="flex flex-col items-center gap-1 group w-14"
                        >
                            <item.icon
                                className={`w-5 h-5 transition-colors ${isActive ? "text-primary" : "text-gray-600 group-hover:text-gray-400"
                                    }`}
                            />
                            <span
                                className={`text-[9px] font-mono uppercase tracking-wider transition-colors ${isActive ? "text-primary" : "text-gray-600 group-hover:text-gray-400"
                                    }`}
                            >
                                {item.label}
                            </span>
                        </Link>
                    );
                })}
            </div>
        </div>
    );
}
