import type { Customer } from "./types";

/**
 * 2 fiktive Kundenrollen mit Bestellhistorie (Konzept §15.1/§15.2). Die
 * Ticket-E-Mail eines Besuchers wird nie hierfür verwendet (Konzept §15.1);
 * Adressen nutzen bewusst example.org.
 */
export const customers: Customer[] = [
  {
    id: "max-mustermann",
    nameKey: "shop.customer.max-mustermann.name",
    segmentKey: "shop.customer.max-mustermann.segment",
    emailKey: "shop.customer.max-mustermann.email",
    phoneKey: "shop.customer.max-mustermann.phone",
    addressKey: "shop.customer.max-mustermann.address",
    notesKey: "shop.customer.max-mustermann.notes",
    orderHistory: [
      {
        orderNumber: "DEMO-1042",
        dateLabelKey: "shop.customer.max-mustermann.order1.date",
        lines: [{ productId: "arc-tisch", quantity: 1 }],
      },
    ],
  },
  {
    id: "erika-beispiel",
    nameKey: "shop.customer.erika-beispiel.name",
    segmentKey: "shop.customer.erika-beispiel.segment",
    emailKey: "shop.customer.erika-beispiel.email",
    phoneKey: "shop.customer.erika-beispiel.phone",
    addressKey: "shop.customer.erika-beispiel.address",
    notesKey: "shop.customer.erika-beispiel.notes",
    orderHistory: [
      {
        orderNumber: "DEMO-0877",
        dateLabelKey: "shop.customer.erika-beispiel.order1.date",
        lines: [
          { productId: "vio-tischleuchte", quantity: 2 },
          { productId: "kissenset-leinen", quantity: 1 },
        ],
      },
    ],
  },
];

export function findCustomer(customerId: string): Customer | undefined {
  return customers.find((customer) => customer.id === customerId);
}
