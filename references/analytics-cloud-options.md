# Analytics: Infrastructure Building Blocks

Part of the analytics rules. Entry point and workflow: `product-analytics.md`.

Read this when choosing storage, messaging, warehouse, process-mining or
reporting infrastructure. These are **optional building blocks, not a stack
to provision**. Start from the smallest option that meets the stated volume,
durability, retention, query and budget needs, and usually that is the
application's existing database. Check current pricing and regional
availability in official docs before recommending anything. Don't create
cloud resources from this skill. Propose them, with cost, for the user to
provision.

## Contents

1. Decision guide
2. Options by platform
3. Escalation path

---

## 1. Decision guide

| Need | Smallest fit | Move up when |
|---|---|---|
| Durable business event history | Table(s) in the existing relational database | The table hurts OLTP performance, or analytical queries slow the app |
| Asynchronous delivery | Outbox + polling relay on the existing job runner | Several consumers, bursty load, or cross-team decoupling |
| Analytical queries | SQL on the event table or a read replica | Billions of rows, sub-second aggregation over long windows, or many concurrent analysts |
| Long-term raw retention | Retention in the event table | Retention needs exceed what the OLTP database should hold; cheap archive needed |
| Reporting | The provider's dashboards, or SQL + a notebook | Recurring stakeholder reporting across sources |
| Process mining | SQL + PM4Py | Discovery and conformance at scale, business users self-serving |

## 2. Options by platform

| Building block | Azure | AWS | Google Cloud | Self-hosted / open source |
|---|---|---|---|---|
| Durable event history (OLTP) | Azure SQL Database, Azure Database for PostgreSQL / MySQL | Amazon RDS, Aurora | Cloud SQL, AlloyDB | PostgreSQL, MySQL, SQL Server |
| Queue (point-to-point) | Azure Service Bus queues, Storage Queues | Amazon SQS | Cloud Tasks, Pub/Sub | RabbitMQ, NATS JetStream |
| Pub/sub, fan-out | Service Bus topics, Event Grid | Amazon SNS, EventBridge | Pub/Sub, Eventarc | RabbitMQ exchanges, NATS |
| High-volume streaming | Event Hubs (Kafka-compatible) | Kinesis Data Streams, Amazon MSK | Pub/Sub, Managed Service for Apache Kafka | Apache Kafka, Redpanda |
| Change data capture | SQL Server/Azure SQL CDC, Cosmos DB change feed | DMS, DynamoDB Streams | Datastream | Debezium |
| Analytical store | Azure Data Explorer, Microsoft Fabric (Eventhouse / Warehouse), Synapse | Amazon Redshift, Athena over S3 | BigQuery | ClickHouse, DuckDB, PostgreSQL + TimescaleDB |
| Raw long-term retention | Azure Data Lake Storage Gen2 / Blob Storage | Amazon S3 (+ Glacier tiers) | Cloud Storage (+ Archive class) | MinIO, any S3-compatible store, Parquet files |
| Process mining | Power Automate Process Mining | Celonis, PM4Py on any compute | Celonis, PM4Py on any compute | PM4Py, ProM, Apromore CE |
| Reporting / BI | Power BI | Amazon QuickSight | Looker, Looker Studio | Metabase, Apache Superset, Grafana |
| Technical telemetry | Azure Monitor / Application Insights | CloudWatch, X-Ray | Cloud Monitoring, Cloud Trace | OpenTelemetry Collector + Prometheus / Grafana / Jaeger |

Notes:
- Commercial process-mining tools (Celonis, SAP Signavio, UiPath, Disco) aren't tied to any cloud.
- Prefer services already in the organization's estate and contracts over new ones.
- Product-analytics providers that offer warehouse export or sync can feed the analytical store, so the provider doesn't have to become the system of record.

## 3. Escalation path

Add each step only when the previous one demonstrably falls short, and
record why in the summary:

1. Event table in the existing database + SQL queries.
2. + Outbox relay forwarding to the product-analytics provider.
3. + Read replica or a scheduled export to an analytical store / Parquet in object storage.
4. + Message broker for several consumers or buffering.
5. + Streaming ingestion into a columnar analytical store.
6. + Dedicated process-mining or BI platform.

For each proposed component, state: why it's needed, the expected volume,
the estimated monthly cost (verified pricing link), who operates it, and
the retention and access policy.
