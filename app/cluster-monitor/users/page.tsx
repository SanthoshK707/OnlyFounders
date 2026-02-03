"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
    Search,
    Users,
    User,
    Shield,
    Eye,
    ChevronRight,
    Loader2,
    AlertTriangle,
    Filter,
    UserCheck,
    UserX
} from "lucide-react";
import ClusterMonitorBottomNav from "../../components/ClusterMonitorBottomNav";
import { createClient } from "@/lib/supabase/client";
import type { Profile, UserRole } from "@/lib/types/OnlyFoundersEvent";

type UserWithTeam = Profile & {
    team?: {
        id: string;
        name: string;
        cluster?: {
            id: string;
            name: string;
        };
    };
};

export default function UsersPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [users, setUsers] = useState<UserWithTeam[]>([]);
    const [filteredUsers, setFilteredUsers] = useState<UserWithTeam[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [roleFilter, setRoleFilter] = useState<UserRole | "all">("all");
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchData = useCallback(async () => {
        try {
            // Check auth
            const userRes = await fetch('/api/auth/me');
            if (!userRes.ok) {
                router.push('/auth/login');
                return;
            }
            const userData = await userRes.json();
            const profile = userData.user?.profile;
            
            if (!profile || (profile.role !== 'cluster_monitor' && profile.role !== 'super_admin')) {
                router.push('/dashboard');
                return;
            }
            setIsSuperAdmin(profile.role === 'super_admin');

            // Fetch users - using the auth/me endpoint extended functionality
            // For now, we'll use the teams endpoint with admin flag to get user data
            const teamsRes = await fetch('/api/teams?admin=true');
            if (teamsRes.ok) {
                const teamsData = await teamsRes.json();
                
                // Extract all users from teams
                const allUsers: UserWithTeam[] = [];
                const seenIds = new Set<string>();
                
                for (const team of teamsData.teams || []) {
                    for (const member of team.members || []) {
                        if (!seenIds.has(member.id)) {
                            seenIds.add(member.id);
                            allUsers.push({
                                ...member,
                                team: {
                                    id: team.id,
                                    name: team.name,
                                    cluster: team.cluster
                                }
                            });
                        }
                    }
                }
                
                setUsers(allUsers);
                setFilteredUsers(allUsers);
            }
        } catch (err) {
            console.error('Failed to fetch data:', err);
            setError('Failed to load users');
        } finally {
            setLoading(false);
        }
    }, [router]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    // Filter users based on search and role
    useEffect(() => {
        let filtered = users;
        
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            filtered = filtered.filter(u => 
                u.full_name?.toLowerCase().includes(query) ||
                u.email?.toLowerCase().includes(query) ||
                u.entity_id?.toLowerCase().includes(query) ||
                u.team?.name?.toLowerCase().includes(query)
            );
        }
        
        if (roleFilter !== "all") {
            filtered = filtered.filter(u => u.role === roleFilter);
        }
        
        setFilteredUsers(filtered);
    }, [users, searchQuery, roleFilter]);

    const getRoleBadgeColor = (role: UserRole) => {
        switch (role) {
            case 'super_admin': return 'bg-red-500/20 text-red-400 border-red-500/30';
            case 'cluster_monitor': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
            case 'gate_volunteer': return 'bg-green-500/20 text-green-400 border-green-500/30';
            case 'team_lead': return 'bg-primary/20 text-primary border-primary/30';
            default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
        }
    };

    const getRoleLabel = (role: UserRole) => {
        switch (role) {
            case 'super_admin': return 'Super Admin';
            case 'cluster_monitor': return 'Monitor';
            case 'gate_volunteer': return 'Gate';
            case 'team_lead': return 'Lead';
            default: return 'Participant';
        }
    };

    if (loading) {
        return (
            <main className="min-h-screen bg-black text-white flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </main>
        );
    }

    return (
        <main className="min-h-screen bg-black text-white relative overflow-hidden pb-24">
            {/* Header */}
            <header className="px-4 py-4 border-b border-[#1A1A1A]">
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                        <Users className="w-6 h-6 text-primary" />
                        <div>
                            <h1 className="text-lg font-bold">Users</h1>
                            <p className="text-[10px] text-gray-500 font-mono">{users.length} TOTAL</p>
                        </div>
                    </div>
                </div>

                {/* Search */}
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search by name, email, or ID..."
                        className="w-full bg-[#0A0A0A] border border-[#262626] text-white py-2.5 pl-10 pr-4 text-sm focus:outline-none focus:border-primary"
                    />
                </div>

                {/* Role Filter */}
                <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
                    {(['all', 'participant', 'team_lead', 'cluster_monitor', 'gate_volunteer', 'super_admin'] as const).map((role) => (
                        <button
                            key={role}
                            onClick={() => setRoleFilter(role)}
                            className={`px-3 py-1.5 text-xs font-mono whitespace-nowrap transition-colors ${
                                roleFilter === role
                                    ? 'bg-primary text-black'
                                    : 'bg-[#1A1A1A] text-gray-400 hover:bg-[#262626]'
                            }`}
                        >
                            {role === 'all' ? 'ALL' : role.replace('_', ' ').toUpperCase()}
                        </button>
                    ))}
                </div>
            </header>

            <div className="px-4 py-4">
                {/* Stats Row */}
                <div className="grid grid-cols-4 gap-2 mb-4">
                    <div className="bg-[#0A0A0A] border border-[#1A1A1A] p-3 text-center">
                        <p className="text-lg font-bold text-white">{users.filter(u => u.role === 'participant').length}</p>
                        <p className="text-[9px] text-gray-500 font-mono">PARTICIPANTS</p>
                    </div>
                    <div className="bg-[#0A0A0A] border border-[#1A1A1A] p-3 text-center">
                        <p className="text-lg font-bold text-primary">{users.filter(u => u.role === 'team_lead').length}</p>
                        <p className="text-[9px] text-gray-500 font-mono">LEADS</p>
                    </div>
                    <div className="bg-[#0A0A0A] border border-[#1A1A1A] p-3 text-center">
                        <p className="text-lg font-bold text-blue-400">{users.filter(u => u.role === 'cluster_monitor').length}</p>
                        <p className="text-[9px] text-gray-500 font-mono">MONITORS</p>
                    </div>
                    <div className="bg-[#0A0A0A] border border-[#1A1A1A] p-3 text-center">
                        <p className="text-lg font-bold text-green-400">{users.filter(u => u.is_active !== false).length}</p>
                        <p className="text-[9px] text-gray-500 font-mono">ACTIVE</p>
                    </div>
                </div>

                {/* Users List */}
                <div className="space-y-2">
                    {filteredUsers.length === 0 ? (
                        <div className="text-center py-12">
                            <User className="w-12 h-12 text-gray-700 mx-auto mb-4" />
                            <p className="text-gray-500">No users found</p>
                        </div>
                    ) : (
                        filteredUsers.map((user) => (
                            <div
                                key={user.id}
                                className="border border-[#1A1A1A] bg-[#0A0A0A] p-3 flex items-center gap-3"
                            >
                                {/* Avatar */}
                                <div className="w-10 h-10 rounded-full bg-[#1A1A1A] border border-[#262626] flex items-center justify-center overflow-hidden flex-shrink-0">
                                    {user.photo_url ? (
                                        <img src={user.photo_url} alt="" className="w-full h-full object-cover" />
                                    ) : (
                                        <User className="w-5 h-5 text-gray-600" />
                                    )}
                                </div>

                                {/* Info */}
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <h4 className="font-semibold text-white truncate">{user.full_name}</h4>
                                        <span className={`px-2 py-0.5 text-[9px] font-mono border ${getRoleBadgeColor(user.role)}`}>
                                            {getRoleLabel(user.role)}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-500 truncate">{user.email}</p>
                                    {user.team && (
                                        <p className="text-xs text-gray-600">
                                            {user.team.name} {user.team.cluster && `• ${user.team.cluster.name}`}
                                        </p>
                                    )}
                                </div>

                                {/* Entity ID */}
                                {user.entity_id && (
                                    <div className="text-right flex-shrink-0">
                                        <p className="text-[10px] text-gray-600 font-mono">{user.entity_id}</p>
                                    </div>
                                )}

                                {/* Status Indicator */}
                                <div className="flex-shrink-0">
                                    {user.is_active !== false ? (
                                        <UserCheck className="w-4 h-4 text-green-500" />
                                    ) : (
                                        <UserX className="w-4 h-4 text-gray-600" />
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>

            {/* Bottom Navigation */}
            <ClusterMonitorBottomNav />

            {/* Error Toast */}
            {error && (
                <div className="fixed top-4 left-4 right-4 bg-red-500/10 border border-red-500 p-4 z-50">
                    <div className="flex items-center gap-3">
                        <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0" />
                        <p className="text-sm text-red-400">{error}</p>
                        <button 
                            onClick={() => setError(null)}
                            className="ml-auto text-red-400 hover:text-red-300"
                        >
                            ×
                        </button>
                    </div>
                </div>
            )}
        </main>
    );
}
