"""ORM 모델 등록 지점. Alembic과 스키마 일치 검사가 이 metadata를 쓴다.

각 모듈의 `infrastructure` 모델을 여기서 import해 `Base.metadata`에 등록한다.
"""

from __future__ import annotations

from sqlalchemy import MetaData

from chz_crm.modules.activity.infrastructure import models as activity_models
from chz_crm.modules.audit.infrastructure import models as audit_models
from chz_crm.modules.catalog.infrastructure import models as catalog_models
from chz_crm.modules.customer.infrastructure import models as customer_models
from chz_crm.modules.iam.infrastructure import models as iam_models
from chz_crm.modules.iam.infrastructure import rbac_models as iam_rbac_models
from chz_crm.modules.iam.infrastructure import reference_models as iam_reference_models
from chz_crm.modules.integration.infrastructure import models as integration_models
from chz_crm.modules.quotation.infrastructure import models as quotation_models
from chz_crm.modules.sales.infrastructure import lead_models as sales_lead_models
from chz_crm.modules.sales.infrastructure import models as sales_models
from chz_crm.modules.sales.infrastructure import opportunity_models as sales_opportunity_models
from chz_crm.shared import audit as audit_log_models
from chz_crm.shared import idempotency as idempotency_models
from chz_crm.shared.db import Base

target_metadata: MetaData = Base.metadata

__all__ = [
    "activity_models",
    "audit_log_models",
    "audit_models",
    "catalog_models",
    "customer_models",
    "iam_models",
    "iam_rbac_models",
    "iam_reference_models",
    "idempotency_models",
    "integration_models",
    "quotation_models",
    "sales_lead_models",
    "sales_models",
    "sales_opportunity_models",
    "target_metadata",
]
