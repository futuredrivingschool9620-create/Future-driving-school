import { useLiveRefresh } from '../../hooks/useSSE';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { customerApi } from '../../lib/api';
import { validatePhoneNumber } from '../../lib/phoneValidation';
import { validateAndFormatVehicleNumber } from '../../lib/vehicleValidation';
import type { Customer } from '../../types';
import StatusBadge from '../../components/shared/StatusBadge';
import { useVirtualTable } from '../../hooks/useVirtualTable';
import SEO from '../../components/shared/SEO';

const enrichDocStatus = (doc: any) => {
  if (!doc) return null;
  let status = doc.status;
  let daysRemaining = doc.daysRemaining;
  if (!status && doc.endDate) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(doc.endDate);
    end.setHours(0, 0, 0, 0);
    daysRemaining = Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    if (daysRemaining < 0) status = 'EXPIRED';
    else if (daysRemaining === 0) status = 'EXPIRES_TODAY';
    else if (daysRemaining <= 7) status = 'CRITICAL';
    else if (daysRemaining <= 15) status = 'DUE_SOON';
    else if (daysRemaining <= 30) status = 'UPCOMING';
    else status = 'ACTIVE';
  }
  return {
    ...doc,
    status: status || 'ACTIVE',
    daysRemaining: daysRemaining ?? 0,
  };
};

interface CategorizedDocs {
  insuranceDoc: any;
  fcDoc: any;
  taxDoc: any;
  otherDocs: any[];
}

const categorizeDocList = (rawDocs: any[]): CategorizedDocs => {
  let insuranceDoc: any = null;
  let fcDoc: any = null;
  let taxDoc: any = null;
  const otherDocs: any[] = [];

  for (const raw of rawDocs) {
    if (raw.isCurrent === false) continue;
    const doc = enrichDocStatus(raw);
    if (!doc) continue;
    const name = (doc.documentName || '').toLowerCase().trim();
    if (name.includes('insurance') || name === 'ins') {
      if (!insuranceDoc) insuranceDoc = doc;
      else otherDocs.push(doc);
    } else if (name.includes('fitness') || name === 'fc' || name.includes('(fc)')) {
      if (!fcDoc) fcDoc = doc;
      else otherDocs.push(doc);
    } else if (name.includes('tax')) {
      if (!taxDoc) taxDoc = doc;
      else otherDocs.push(doc);
    } else {
      otherDocs.push(doc);
    }
  }

  return { insuranceDoc, fcDoc, taxDoc, otherDocs };
};

const getVehicleDocCategories = (v: any): CategorizedDocs => {
  let docList: any[] = [];
  if (v.allDocuments && Array.isArray(v.allDocuments) && v.allDocuments.length > 0) {
    docList = v.allDocuments;
  } else if (v.currentDocuments && typeof v.currentDocuments === 'object') {
    docList = Object.values(v.currentDocuments);
  } else if (v.documents && Array.isArray(v.documents)) {
    docList = v.documents;
  }
  return categorizeDocList(docList);
};

const getCustomerDocCategories = (customer: any): CategorizedDocs => {
  let docList: any[] = [];
  if (customer.currentDocuments && typeof customer.currentDocuments === 'object') {
    docList = Object.values(customer.currentDocuments);
  } else if (customer.documents && Array.isArray(customer.documents)) {
    docList = customer.documents;
  }
  return categorizeDocList(docList);
};

export default function CustomerListPage() {
  const location = useLocation();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [successMessage, setSuccessMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [customerToDelete, setCustomerToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const { containerRef, visibleItems, topSpacerHeight, bottomSpacerHeight } = useVirtualTable({
    items: customers,
    estimatedRowHeight: 80,
  });

  useEffect(() => {
    if (location.state?.message) {
      setSuccessMessage(location.state.message);
      window.history.replaceState({}, document.title);
      const t = setTimeout(() => setSuccessMessage(''), 4000);
      return () => clearTimeout(t);
    }
  }, [location.state]);

  const fetchCustomersRequest = useRef(0);
  const fetchCustomers = useCallback(async (background = false) => {
    const request = ++fetchCustomersRequest.current;
    try {
      if (!background) setIsLoading(true);
      const res = searchQuery
        ? await customerApi.search(searchQuery, page)
        : await customerApi.getAll(page);

      if (request !== fetchCustomersRequest.current) return;
      setCustomers(res.data);
      setTotalPages(res.pagination.totalPages);
      setTotalItems(res.pagination.total);
    } catch (error) {
      console.error('Failed to fetch customers:', error);
    } finally {
      if (request === fetchCustomersRequest.current) setIsLoading(false);
    }
  }, [page, searchQuery]);

  useLiveRefresh(() => fetchCustomers(true));

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchCustomers();
  };

  const handleConfirmDelete = async () => {
    if (!customerToDelete) return;
    const { id, name } = customerToDelete;
    setIsDeleting(true);
    try {
      // Optimistically remove from current list
      setCustomers(prev => prev.filter(c => c.id !== id));
      setTotalItems(prev => Math.max(0, prev - 1));
      await customerApi.delete(id);
      setSuccessMessage(`Customer "${name}" deleted successfully.`);
      setTimeout(() => setSuccessMessage(''), 4000);
      setCustomerToDelete(null);
      fetchCustomers();
    } catch (error: any) {
      console.error('Failed to delete customer:', error);
      setErrorMessage(error?.response?.data?.error || 'Failed to delete customer. Please try again.');
      setTimeout(() => setErrorMessage(''), 4000);
      setCustomerToDelete(null);
      fetchCustomers();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6 w-full mx-auto">
      <SEO
        title="Customer Directory"
        description="Search, view, and manage customers, vehicle details, and document validity at Future Driving School."
      />
      {/* Toast Feedback */}
      {successMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-2.5">
            <svg className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            </svg>
            <span className="font-medium">{successMessage}</span>
          </div>
          <button
            onClick={() => setSuccessMessage('')}
            className="text-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 font-bold ml-2"
          >
            &times;
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-2.5">
            <svg className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
            </svg>
            <span className="font-medium">{errorMessage}</span>
          </div>
          <button
            onClick={() => setErrorMessage('')}
            className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-300 font-bold ml-2"
          >
            &times;
          </button>
        </div>
      )}

      {/* Header and Actions */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text-primary)' }}>Customers</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted)' }}>
            Manage your {totalItems} registered customers and their vehicles
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to="/customers/new?mode=pdf"
            className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-sm font-semibold transition-all shadow-sm hover:-translate-y-0.5"
          >
            <svg className="w-4 h-4 text-indigo-600 dark:text-indigo-400" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
            </svg>
            Uploaded PDF
          </Link>
          <Link
            to="/customers/new"
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold transition-all shadow-lg shadow-indigo-500/30 hover:-translate-y-0.5"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            Add Customer
          </Link>
        </div>
      </div>

      {/* Search Bar */}
      <div className="glass-card p-4">
        <form onSubmit={handleSearch} className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <svg className="h-5 w-5 text-slate-400" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
            </svg>
          </div>
          <input
            type="text"
            placeholder="Search by name, phone, or vehicle number..."
            className="block w-full pl-10 pr-3 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/50 dark:bg-slate-800/50 focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors sm:text-sm"
            style={{ color: 'var(--color-text-primary)' }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button
            type="submit"
            className="absolute inset-y-1.5 right-1.5 px-4 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-lg text-sm font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
          >
            Search
          </button>
        </form>
      </div>

      {/* Customer List */}
      <div className="glass-card overflow-hidden">
        <div ref={containerRef} className="overflow-x-auto">
          <table className="min-w-[1360px] w-full divide-y divide-slate-200 dark:divide-slate-700">
            <thead className="bg-slate-50/50 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[200px]">
                  Customer
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[140px]">
                  Contact
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[280px]">
                  Vehicles
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[140px]">
                  Insurance
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[140px]">
                  Fitness (FC)
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[140px]">
                  Road Tax
                </th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[160px]">
                  Other / Custom
                </th>
                <th className="px-4 py-3.5 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider min-w-[120px]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700 bg-white/50 dark:bg-slate-900/50">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="inline-block w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                    <p className="mt-4 text-slate-500">Loading customers...</p>
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="mx-auto w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4">
                      <svg className="w-8 h-8 text-slate-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
                      </svg>
                    </div>
                    <p className="text-slate-900 dark:text-white font-medium text-lg">No customers found</p>
                    <p className="text-slate-500 mt-1">Try adjusting your search or add a new customer.</p>
                  </td>
                </tr>
              ) : (
                <>
                  {topSpacerHeight > 0 && (
                    <tr style={{ height: topSpacerHeight, border: 0 }}><td colSpan={8} style={{ height: topSpacerHeight, padding: 0, border: 0 }} /></tr>
                  )}
                  {visibleItems.map(({ item: customer }) => {
                    return (
                      <tr key={customer.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/80 transition-colors">
                      <td className="px-4 py-4 whitespace-nowrap align-top">
                        <div className="flex items-center">
                          <div className="h-10 w-10 rounded-full bg-gradient-to-br from-indigo-100 to-purple-100 dark:from-indigo-900/50 dark:to-purple-900/50 text-indigo-700 dark:text-indigo-300 flex items-center justify-center flex-shrink-0">
                            <span className="font-bold text-sm">
                              {customer.firstName.charAt(0)}{(customer.secondName || '').charAt(0)}
                            </span>
                          </div>
                          <div className="ml-3">
                            <div className="flex items-center gap-2">
                              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                {customer.fullName || [customer.firstName, customer.secondName].filter(Boolean).join(' ') || customer.firstName}
                              </div>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              Added {new Date(customer.createdAt).toLocaleDateString('en-IN')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap align-top">
                        <div className="flex flex-col gap-1">
                          <div className="text-sm text-slate-900 dark:text-slate-300 font-mono">
                            <span>{customer.phoneNumber}</span>
                          </div>
                          {!validatePhoneNumber(customer.phoneNumber).valid && (
                            <span
                              className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1"
                              title={validatePhoneNumber(customer.phoneNumber).error}
                            >
                              <span>⚠️</span> Invalid Mobile
                            </span>
                          )}
                        </div>
                      </td>
                    <td className="px-4 py-4 whitespace-nowrap align-top">
                      {customer.vehicles && customer.vehicles.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {customer.vehicles.map((v) => {
                            const vValid = validateAndFormatVehicleNumber(v.vehicleNumber).valid;
                            return (
                              <div key={v.id} className="flex items-center gap-2 h-8 whitespace-nowrap">
                                <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold font-mono border shrink-0 ${
                                  vValid
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                    : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                }`} title={!vValid ? 'Invalid vehicle registration format' : undefined}>
                                  {v.vehicleNumber}
                                  {!vValid && <span className="ml-1 text-[9px]">⚠️</span>}
                                </span>
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
                                  {v.vehicleType}
                                </span>
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                                  v.status === 'Active'
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                                    : v.status === 'Expired'
                                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                                    : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                                }`}>
                                  {v.status}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 h-8 whitespace-nowrap">
                          <div className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-bold font-mono text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shrink-0">
                            {customer.vehicleNumber || 'No vehicle'}
                          </div>
                          {customer.vehicleType && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/40 shrink-0">
                              {customer.vehicleType}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    {/* Insurance */}
                    <td className="px-4 py-4 whitespace-nowrap align-top">
                      {customer.vehicles && customer.vehicles.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {customer.vehicles.map((v) => {
                            const { insuranceDoc } = getVehicleDocCategories(v);
                            return (
                              <div key={v.id} className="flex items-center h-8 whitespace-nowrap">
                                {insuranceDoc ? (
                                  <div className="shrink-0" title={`Insurance: Valid until ${new Date(insuranceDoc.endDate).toLocaleDateString('en-IN')}`}>
                                    <StatusBadge status={insuranceDoc.status} daysRemaining={insuranceDoc.daysRemaining} compact />
                                  </div>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center h-8 whitespace-nowrap">
                          {getCustomerDocCategories(customer).insuranceDoc ? (
                            <div className="shrink-0" title={`Insurance: Valid until ${new Date(getCustomerDocCategories(customer).insuranceDoc.endDate).toLocaleDateString('en-IN')}`}>
                              <StatusBadge
                                status={getCustomerDocCategories(customer).insuranceDoc.status}
                                daysRemaining={getCustomerDocCategories(customer).insuranceDoc.daysRemaining}
                                compact
                              />
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Fitness (FC) */}
                    <td className="px-4 py-4 whitespace-nowrap align-top">
                      {customer.vehicles && customer.vehicles.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {customer.vehicles.map((v) => {
                            const { fcDoc } = getVehicleDocCategories(v);
                            return (
                              <div key={v.id} className="flex items-center h-8 whitespace-nowrap">
                                {fcDoc ? (
                                  <div className="shrink-0" title={`Fitness (FC): Valid until ${new Date(fcDoc.endDate).toLocaleDateString('en-IN')}`}>
                                    <StatusBadge status={fcDoc.status} daysRemaining={fcDoc.daysRemaining} compact />
                                  </div>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center h-8 whitespace-nowrap">
                          {getCustomerDocCategories(customer).fcDoc ? (
                            <div className="shrink-0" title={`Fitness (FC): Valid until ${new Date(getCustomerDocCategories(customer).fcDoc.endDate).toLocaleDateString('en-IN')}`}>
                              <StatusBadge
                                status={getCustomerDocCategories(customer).fcDoc.status}
                                daysRemaining={getCustomerDocCategories(customer).fcDoc.daysRemaining}
                                compact
                              />
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Road Tax */}
                    <td className="px-4 py-4 whitespace-nowrap align-top">
                      {customer.vehicles && customer.vehicles.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {customer.vehicles.map((v) => {
                            const { taxDoc } = getVehicleDocCategories(v);
                            return (
                              <div key={v.id} className="flex items-center h-8 whitespace-nowrap">
                                {taxDoc ? (
                                  <div className="shrink-0" title={`Road Tax: Valid until ${new Date(taxDoc.endDate).toLocaleDateString('en-IN')}`}>
                                    <StatusBadge status={taxDoc.status} daysRemaining={taxDoc.daysRemaining} compact />
                                  </div>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center h-8 whitespace-nowrap">
                          {getCustomerDocCategories(customer).taxDoc ? (
                            <div className="shrink-0" title={`Road Tax: Valid until ${new Date(getCustomerDocCategories(customer).taxDoc.endDate).toLocaleDateString('en-IN')}`}>
                              <StatusBadge
                                status={getCustomerDocCategories(customer).taxDoc.status}
                                daysRemaining={getCustomerDocCategories(customer).taxDoc.daysRemaining}
                                compact
                              />
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Other / Custom */}
                    <td className="px-4 py-4 whitespace-nowrap align-top">
                      {customer.vehicles && customer.vehicles.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {customer.vehicles.map((v) => {
                            const { otherDocs } = getVehicleDocCategories(v);
                            return (
                              <div key={v.id} className="flex items-center h-8 whitespace-nowrap">
                                {otherDocs && otherDocs.length > 0 ? (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {otherDocs.map((doc: any) => (
                                      <div
                                        key={doc.id || doc.documentName}
                                        className="inline-flex items-center gap-1 shrink-0"
                                        title={`${doc.documentName}: Valid until ${new Date(doc.endDate).toLocaleDateString('en-IN')}`}
                                      >
                                        <StatusBadge status={doc.status} daysRemaining={doc.daysRemaining} compact />
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center h-8 whitespace-nowrap">
                          {getCustomerDocCategories(customer).otherDocs?.length > 0 ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {getCustomerDocCategories(customer).otherDocs.map((doc: any) => (
                                <div
                                  key={doc.id || doc.documentName}
                                  className="inline-flex items-center gap-1 shrink-0"
                                  title={`${doc.documentName}: Valid until ${new Date(doc.endDate).toLocaleDateString('en-IN')}`}
                                >
                                  <StatusBadge status={doc.status} daysRemaining={doc.daysRemaining} compact />
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600 text-xs font-mono select-none pl-2">—</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-right text-sm font-medium align-top">
                      <div className="flex items-center justify-end gap-3 h-8">
                        <Link
                          to={`/customers/${customer.id}`}
                          className="text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300"
                        >
                          View
                        </Link>
                        <Link
                          to={`/customers/${customer.id}/edit`}
                          className="text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          Edit
                        </Link>
                        <button
                          type="button"
                          onClick={() => setCustomerToDelete({
                            id: customer.id,
                            name: customer.fullName || `${customer.firstName} ${customer.secondName || ''}`.trim(),
                          })}
                          className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 font-medium"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
                {bottomSpacerHeight > 0 && (
                  <tr style={{ height: bottomSpacerHeight, border: 0 }}><td colSpan={8} style={{ height: bottomSpacerHeight, padding: 0, border: 0 }} /></tr>
                )}
              </>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
            <div className="text-sm text-slate-500">
              Showing page <span className="font-semibold text-slate-900 dark:text-white">{page}</span> of{' '}
              <span className="font-semibold text-slate-900 dark:text-white">{totalPages}</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                Previous
              </button>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* In-App Delete Confirmation Modal */}
      {customerToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-2">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
              </svg>
            </div>
            <div className="text-center space-y-2">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Delete Customer</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Are you sure you want to delete <span className="font-bold text-slate-900 dark:text-white">"{customerToDelete.name}"</span>?
              </p>
              <p className="text-xs text-rose-500 font-medium">
                This will deactivate the customer and all associated documents.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-3">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setCustomerToDelete(null)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-all shadow-md shadow-red-500/20 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isDeleting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Delete Customer</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
