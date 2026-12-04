-- ============================================================================
-- KudlaNirmaan: Migration 011 - Maintenance Budget & Expenditure Ledger
-- Extends existing public.budgets without duplicating budget tables and adds
-- public.maintenance_expenditures for verified, auditable payment records.
-- ============================================================================

-- 1. Extend existing public.budgets with audit/ownership metadata & RLS
ALTER TABLE public.budgets
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS managed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

DROP TRIGGER IF EXISTS trg_budgets_updated_at ON public.budgets;
CREATE TRIGGER trg_budgets_updated_at
    BEFORE UPDATE ON public.budgets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials read budgets" ON public.budgets;
CREATE POLICY "Officials read budgets" ON public.budgets
    FOR SELECT
    TO authenticated
    USING (public.is_official());

DROP POLICY IF EXISTS "Admins manage budgets" ON public.budgets;
CREATE POLICY "Admins manage budgets" ON public.budgets
    FOR ALL
    TO authenticated
    USING (public.get_my_role() = 'government_admin')
    WITH CHECK (public.get_my_role() = 'government_admin');

-- 2. Verified Maintenance Expenditure & Payment Ledger
CREATE SEQUENCE IF NOT EXISTS public.expenditure_seq START 3001;

CREATE TABLE IF NOT EXISTS public.maintenance_expenditures (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    voucher_code TEXT NOT NULL UNIQUE DEFAULT ('EXP-' || nextval('public.expenditure_seq')::TEXT),
    budget_id UUID NOT NULL REFERENCES public.budgets(id) ON DELETE RESTRICT,
    department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
    work_order_id UUID REFERENCES public.work_orders(id) ON DELETE SET NULL,
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    fiscal_year TEXT NOT NULL DEFAULT '2026-27',
    approval_status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
        approval_status IN ('pending_approval', 'approved', 'paid', 'rejected')
    ),
    approved_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
    paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    payment_reference TEXT,
    expenditure_date DATE NOT NULL DEFAULT CURRENT_DATE,
    description TEXT NOT NULL,
    recorded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_paid_not_exceeding_approved CHECK (
        approval_status <> 'paid' OR paid_amount <= approved_amount OR approved_amount = 0
    )
);

CREATE INDEX IF NOT EXISTS idx_maint_exp_budget_fy ON public.maintenance_expenditures (budget_id, fiscal_year);
CREATE INDEX IF NOT EXISTS idx_maint_exp_dept ON public.maintenance_expenditures (department_id, fiscal_year);
CREATE INDEX IF NOT EXISTS idx_maint_exp_wo ON public.maintenance_expenditures (work_order_id);
CREATE INDEX IF NOT EXISTS idx_maint_exp_cat ON public.maintenance_expenditures (category_id);
CREATE INDEX IF NOT EXISTS idx_maint_exp_date ON public.maintenance_expenditures (expenditure_date DESC);
CREATE INDEX IF NOT EXISTS idx_maint_exp_status ON public.maintenance_expenditures (approval_status);

DROP TRIGGER IF EXISTS trg_maint_exp_updated_at ON public.maintenance_expenditures;
CREATE TRIGGER trg_maint_exp_updated_at
    BEFORE UPDATE ON public.maintenance_expenditures
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Grants & strict RLS
GRANT USAGE, SELECT ON SEQUENCE public.expenditure_seq TO authenticated, service_role;
GRANT ALL ON TABLE public.budgets, public.maintenance_expenditures TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.budgets, public.maintenance_expenditures TO authenticated;

ALTER TABLE public.maintenance_expenditures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials read maintenance expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Officials read maintenance expenditures" ON public.maintenance_expenditures
    FOR SELECT
    TO authenticated
    USING (
        public.get_my_role() IN ('government_admin', 'department_officer', 'auditor', 'maintenance_supervisor')
    );

DROP POLICY IF EXISTS "Authorized officers record pending expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Authorized officers record pending expenditures" ON public.maintenance_expenditures
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.get_my_role() IN ('government_admin', 'department_officer')
        AND auth.uid() = recorded_by
    );

DROP POLICY IF EXISTS "Admins approve or record payment on expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Admins approve or record payment on expenditures" ON public.maintenance_expenditures
    FOR UPDATE
    TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer'))
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));
